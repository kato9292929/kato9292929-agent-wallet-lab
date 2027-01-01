/**
 * The deposit address (MAINNET_BUYER_BASE_KEY): takes the owner's deposit and shares it out. Never buys anything.
 * Every amount is capped here, whatever is asked for.
 */
import { createWalletClient, decodeAbiParameters, encodeFunctionData, erc20Abi, formatUnits, http, parseEther, parseUnits } from "viem";
import { base } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { BASE, TEMPO } from "../config.mjs";
import { publicClient } from "../base.mjs";

const CAP = { usdc: parseUnits("1", 6), eth: parseEther("0.0003"), tempo: parseUnits("5.60", 6) };
const account = () => {
  const k = process.env.MAINNET_BUYER_BASE_KEY;
  if (!k) throw new Error("MAINNET_BUYER_BASE_KEY is not set");
  return privateKeyToAccount(k.startsWith("0x") ? k : `0x${k}`);
};
export const depositAddress = () => account().address;
const send = async (tx) => {
  const w = createWalletClient({ account: account(), chain: base, transport: http(BASE.rpc, { retryCount: 4 }) });
  const hash = await w.sendTransaction(tx);
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`transaction failed: ${hash}`);
  return hash;
};
export async function sendUsdc(to, amount) {
  const v = parseUnits(amount, 6);
  if (v > CAP.usdc) throw new Error("more than 1 USDC for one wallet");
  return send({ to: BASE.usdc, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, v] }) });
}
export async function sendEth(to, amount) {
  const value = parseEther(amount);
  if (value > CAP.eth) throw new Error("more than 0.0003 ETH");
  return send({ to, value });
}

/** LI.FI's contract on Base, pinned: nothing else is ever approved or called. */
export const LIFI = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const BRIDGE_DATA = [
  {
    type: "tuple",
    components: [
      { name: "transactionId", type: "bytes32" },
      { name: "bridge", type: "string" },
      { name: "integrator", type: "string" },
      { name: "referrer", type: "address" },
      { name: "sendingAssetId", type: "address" },
      { name: "receiver", type: "address" },
      { name: "minAmount", type: "uint256" },
      { name: "destinationChainId", type: "uint256" },
      { name: "hasSourceSwaps", type: "bool" },
      { name: "hasDestinationCall", type: "bool" },
    ],
  },
];
/** Checks a LI.FI quote before anything is signed, from the calldata itself: USDC, to `recipient`, on Tempo. */
export function checkQuote(q, { amount, recipient, minOut }) {
  const t = q.transactionRequest;
  const same = (a, b) => String(a).toLowerCase() === b.toLowerCase();
  if (!same(t.to, LIFI) || !same(q.estimate.approvalAddress, LIFI)) throw new Error("the quote calls another contract than LI.FI's");
  if (t.chainId !== base.id || BigInt(t.value ?? 0) !== 0n) throw new Error("the quote is not a plain Base transaction");
  const [d] = decodeAbiParameters(BRIDGE_DATA, `0x${t.data.slice(10)}`);
  if (!same(d.receiver, recipient)) throw new Error("the quote pays someone else");
  if (d.destinationChainId !== BigInt(TEMPO.chainId) || d.hasDestinationCall) throw new Error("the quote does not end in a transfer on Tempo");
  if (!same(d.sendingAssetId, BASE.usdc) || d.minAmount > amount) throw new Error("the quote takes more than this amount of USDC");
  if (!same(q.action.toToken.address, TEMPO.currency) || BigInt(q.estimate.toAmountMin) < minOut) throw new Error(`the quote gives ${q.estimate.toAmountMin}, too little`);
  return { to: t.to, data: t.data };
}
export async function quoteToTempo(recipient, amount, from = depositAddress()) {
  const q = new URLSearchParams({ fromChain: base.id, toChain: TEMPO.chainId, fromToken: BASE.usdc, toToken: TEMPO.currency, fromAmount: String(amount), fromAddress: from, toAddress: recipient });
  const r = await fetch(`https://li.quest/v1/quote?${q}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`li.fi: HTTP ${r.status}`);
  return r.json();
}
export const approveData = (amount) => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [LIFI, amount] });
export async function bridgeToTempo(recipient, amount) {
  const v = parseUnits(amount, 6);
  if (v > CAP.tempo) throw new Error("more than 5.60 USDC for Tempo");
  const want = { amount: v, recipient, minOut: parseUnits("5.30", 6) };
  checkQuote(await quoteToTempo(recipient, v), want);
  const approve = await send({ to: BASE.usdc, data: approveData(v) });
  const q = await quoteToTempo(recipient, v); // the first one may have gone stale
  const deposit = await send(checkQuote(q, want));
  return { approve, deposit, expectedAtLeast: formatUnits(BigInt(q.estimate.toAmountMin), 6) };
}
export async function balances(address = depositAddress()) {
  const [usdc, eth] = await Promise.all([publicClient.readContract({ address: BASE.usdc, abi: erc20Abi, functionName: "balanceOf", args: [address] }), publicClient.getBalance({ address })]);
  return { usdc: formatUnits(usdc, 6), eth: formatUnits(eth, 18) };
}
