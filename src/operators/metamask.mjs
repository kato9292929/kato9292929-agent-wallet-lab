/** What the owner of the MetaMask smart account does: set it up, cap the agent's delegation, disable it. */
import { createWalletClient, encodeFunctionData, erc20Abi, http, parseUnits } from "viem";
import { base } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createDelegation, getSmartAccountsEnvironment, Implementation, toMetaMaskSmartAccount } from "@metamask/smart-accounts-kit";
import { encodeDelegations, hashDelegation } from "@metamask/smart-accounts-kit/utils";
import { DelegationManager } from "@metamask/smart-accounts-kit/contracts";
import { BASE } from "../config.mjs";
import { publicClient } from "../base.mjs";
import { agentDir, ownerDir, readSecret, secret, writeSecret } from "../store.mjs";

const ID = "metamask";
export const env = getSmartAccountsEnvironment(base.id);
export const ownerAccount = () => privateKeyToAccount(secret(ownerDir(ID), "key", () => ({ key: generatePrivateKey() })).key);
export const agentAccount = () => privateKeyToAccount(secret(agentDir(ID), "key", () => ({ key: generatePrivateKey() })).key);
/** EIP-7702: the smart account has the owner's own address. */
export const fundingAddress = () => ownerAccount().address;
const wallet = () => createWalletClient({ account: ownerAccount(), chain: base, transport: http(BASE.rpc, { retryCount: 4 }) });

export async function setup() {
  const owner = ownerAccount();
  const want = `0xef0100${env.implementations.EIP7702StatelessDeleGatorImpl.slice(2)}`.toLowerCase();
  const code = await publicClient.getCode({ address: owner.address });
  if (code?.toLowerCase() === want) return { tx: null, address: owner.address };
  const w = wallet();
  const authorization = await w.signAuthorization({ contractAddress: env.implementations.EIP7702StatelessDeleGatorImpl, executor: "self" });
  const tx = await w.sendTransaction({ to: owner.address, authorizationList: [authorization] });
  await publicClient.waitForTransactionReceipt({ hash: tx });
  return { tx, address: owner.address };
}

/** Delegate at most `cap` USDC in total to the agent's key. */
export async function grant(name, cap) {
  const owner = ownerAccount();
  const smart = await toMetaMaskSmartAccount({ client: publicClient, implementation: Implementation.Stateless7702, address: owner.address, signer: { account: owner } });
  const delegation = createDelegation({
    environment: env,
    from: owner.address,
    to: agentAccount().address,
    scope: { type: "erc20TransferAmount", tokenAddress: BASE.usdc, maxAmount: parseUnits(cap, 6) },
  });
  const signed = { ...delegation, signature: await smart.signDelegation({ delegation }) };
  writeSecret(agentDir(ID), `grant-${name}`, { delegator: owner.address, cap, permissionContext: encodeDelegations([signed]) });
  writeSecret(ownerDir(ID), `grant-${name}`, { cap, delegation: signed });
  return { cap, hash: hashDelegation(signed) };
}

/** disableDelegation, sent by the smart account itself (EIP-7702: the owner's transaction). Resolves once sent. */
export async function stop(name = "purchase") {
  const { delegation } = readSecret(ownerDir(ID), `grant-${name}`);
  const data = DelegationManager.encode.disableDelegation({ delegation });
  const startedAt = new Date().toISOString();
  const tx = await wallet().sendTransaction({ to: env.DelegationManager, data });
  return { operation: "disableDelegation", startedAt, sentAt: new Date().toISOString(), tx, confirmed: publicClient.waitForTransactionReceipt({ hash: tx, pollingInterval: 500 }).then((r) => ({ status: r.status, at: new Date().toISOString() })) };
}

/** Return what is left to the deposit address. */
export async function sweep(to) {
  const from = ownerAccount().address;
  const left = await publicClient.readContract({ address: BASE.usdc, abi: erc20Abi, functionName: "balanceOf", args: [from] });
  if (left === 0n) return { tx: null };
  const tx = await wallet().sendTransaction({ to: BASE.usdc, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, left] }) });
  await publicClient.waitForTransactionReceipt({ hash: tx });
  return { tx, usdc: String(left) };
}
