/** Base: the 402 before a purchase, balances, and the payment read back from the chain. */
import { createHash } from "node:crypto";
import { createPublicClient, erc20Abi, http, parseEventLogs } from "viem";
import { base } from "viem/chains";
import { BASE, SHOP } from "./config.mjs";

export const publicClient = createPublicClient({ chain: base, transport: http(BASE.rpc, { retryCount: 4 }) });
export const now = () => new Date().toISOString();
export const unb64 = (h) => JSON.parse(Buffer.from(h, "base64").toString("utf8"));

/** The unpaid request: when the 402 came back, and its Base offer. */
export async function challenge(url) {
  const startedAt = now();
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  const challengeAt = now();
  const h = res.headers.get("payment-required");
  if (res.status !== 402 || !h) throw new Error(`expected 402 from the shop, got ${res.status}`);
  const c = unb64(h);
  const offer = c.accepts.find((a) => a.network === BASE.network && a.asset.toLowerCase() === BASE.usdc.toLowerCase());
  if (!offer) throw new Error("the 402 has no USDC on Base");
  if (offer.payTo.toLowerCase() !== SHOP.payTo.toLowerCase()) throw new Error("the 402 pays another address than expected");
  return { startedAt, challengeAt, required: c, offer };
}

export function bodyOf(status, text) {
  return { status, bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), excerpt: text.replace(/\s+/g, " ").slice(0, 200) };
}

export const usdcBalance = (address) => publicClient.readContract({ address: BASE.usdc, abi: erc20Abi, functionName: "balanceOf", args: [address] });

/** What the chain says about one payment to the shop. */
export function readPayment(receipt, { from, amount }) {
  if (receipt.status !== "success") return { ok: false, detail: "取引は失敗" };
  const logs = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs }).filter(
    (l) => l.address.toLowerCase() === BASE.usdc.toLowerCase() && l.args.to.toLowerCase() === SHOP.payTo.toLowerCase() && (!from || l.args.from.toLowerCase() === from.toLowerCase()),
  );
  const got = logs.reduce((s, l) => s + l.args.value, 0n);
  return { ok: got === BigInt(amount), detail: `売り手の受取 ${got} / 価格 ${amount}（最小単位）`, block: Number(receipt.blockNumber) };
}
export async function confirmPayment(tx, want) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx, timeout: 40_000, pollingInterval: 1500 });
  return readPayment(receipt, want);
}
