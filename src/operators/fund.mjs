/**
 * The deposit address (MAINNET_BUYER_BASE_KEY): takes the owner's deposit and shares it out. Never buys anything.
 * Every amount is capped here, whatever is asked for.
 */
import { createWalletClient, decodeFunctionData, encodeFunctionData, erc20Abi, formatUnits, http, parseEther, parseUnits } from "viem";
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

/** Checks a Relay quote before anything is signed: Base only, no ETH, approves exactly `amount`, pays `recipient`. */
export function checkQuote(q, { amount, recipient, minOut }) {
  const items = q.steps.flatMap((s) => (s.kind === "transaction" ? s.items.map((i) => ({ step: s.id, ...i.data })) : [{ step: `not a transaction: ${s.id}` }]));
  for (const i of items) {
    if (!["approve", "deposit"].includes(i.step)) throw new Error(`unexpected step ${i.step}`);
    if (i.chainId !== base.id || BigInt(i.value ?? 0) !== 0n) throw new Error("a step is not a plain Base transaction");
    if (i.step === "approve") {
      const d = decodeFunctionData({ abi: erc20Abi, data: i.data });
      if (i.to.toLowerCase() !== BASE.usdc.toLowerCase() || d.functionName !== "approve" || d.args[1] !== amount) throw new Error("the approval is not for exactly this amount of USDC");
    }
  }
  const out = q.details.currencyOut;
  if (out.currency.chainId !== TEMPO.chainId || out.currency.address.toLowerCase() !== TEMPO.tokens.OUSD.toLowerCase()) throw new Error("the quote does not end in OUSD on Tempo");
  if (q.details.recipient.toLowerCase() !== recipient.toLowerCase()) throw new Error("the quote pays someone else");
  if (BigInt(out.minimumAmount ?? out.amount) < minOut) throw new Error(`the quote gives ${out.amountFormatted}, too little`);
  return items;
}
export async function quoteToTempo(recipient, amount, user = depositAddress()) {
  const r = await fetch("https://api.relay.link/quote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user, recipient, originChainId: base.id, destinationChainId: TEMPO.chainId, originCurrency: BASE.usdc, destinationCurrency: TEMPO.tokens.OUSD, amount: String(amount), tradeType: "EXACT_INPUT" }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`relay: HTTP ${r.status}`);
  return r.json();
}
export async function bridgeToTempo(recipient, amount) {
  const v = parseUnits(amount, 6);
  if (v > CAP.tempo) throw new Error("more than 5.60 USDC for Tempo");
  const q = await quoteToTempo(recipient, v);
  const items = checkQuote(q, { amount: v, recipient, minOut: parseUnits("5.26", 6) });
  const txs = [];
  for (const i of items) txs.push(await send({ to: i.to, data: i.data }));
  return { txs, expected: q.details.currencyOut.amountFormatted };
}
export async function balances(address = depositAddress()) {
  const [usdc, eth] = await Promise.all([publicClient.readContract({ address: BASE.usdc, abi: erc20Abi, functionName: "balanceOf", args: [address] }), publicClient.getBalance({ address })]);
  return { usdc: formatUnits(usdc, 6), eth: formatUnits(eth, 18) };
}
