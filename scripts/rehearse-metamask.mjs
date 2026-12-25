/**
 * No money: the delegation the agent signs, redeemed in an eth_call on Base as MetaMask's facilitator would, with the
 * owner's account and balance overridden. Says whether the cap, the agent's own wider cap and a stop are enforced.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENT_WALLET_LAB_HOME = mkdtempSync(join(tmpdir(), "awl-"));
const { encodeAbiParameters, encodeFunctionData, erc20Abi, keccak256, pad, toHex } = await import("viem");
const { DelegationManager } = await import("@metamask/smart-accounts-kit/contracts");
const { createExecution, ExecutionMode } = await import("@metamask/smart-accounts-kit");
const { decodeDelegations, encodeExecutionCalldatas, decodeRevertReason } = await import("@metamask/smart-accounts-kit/utils");
const op = await import("../src/operators/metamask.mjs");
const agent = await import("../src/agents/metamask.mjs");
const { publicClient, challenge } = await import("../src/base.mjs");
const { BASE, SHOP } = await import("../src/config.mjs");
const { agentDir, readSecret } = await import("../src/store.mjs");

await op.grant("purchase", "0.05");
await op.grant("small", "0.004");
const c = await challenge(SHOP.companyErc7710);
const facilitator = c.offer.extra.facilitatorAddresses[0];
const owner = op.fundingAddress();
const balanceSlot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [owner, 9n]));
const stateOverride = [
  { address: owner, code: `0xef0100${op.env.implementations.EIP7702StatelessDeleGatorImpl.slice(2)}` },
  { address: BASE.usdc, stateDiff: [{ slot: balanceSlot, value: pad(toHex(1_000_000n), { size: 32 }) }] },
];
for (const grant of ["purchase", "small"]) {
  const { key } = readSecret(agentDir("metamask"), "key");
  const g = readSecret(agentDir("metamask"), `grant-${grant}`);
  const p = await agent.payloadClient({ key, permissionContext: g.permissionContext }).createPaymentPayload(c.required);
  const execution = createExecution({ target: BASE.usdc, callData: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [SHOP.payTo, BigInt(c.offer.amount)] }) });
  const data = DelegationManager.encode.redeemDelegations({ delegations: [decodeDelegations(p.payload.permissionContext)], modes: [ExecutionMode.SingleDefault], executions: [[execution]] });
  try {
    await publicClient.call({ account: facilitator, to: op.env.DelegationManager, data, stateOverride });
    console.log(grant, g.cap, "would pay", c.offer.amount);
  } catch (e) {
    console.log(grant, g.cap, "refused:", e.shortMessage ?? e.message, String(e.details ?? "").slice(0, 200));
  }
}
