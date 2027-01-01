/** The parent: hands every sub-agent the same jobs and writes down what happened. */
import { randomUUID } from "node:crypto";
import { formatUnits, http, createPublicClient, erc20Abi, parseAbiItem } from "viem";
import { tempo } from "viem/chains";
import { BASE, OPENROUTER, SHOP, TEMPO } from "./config.mjs";
import { confirmPayment, now, usdcBalance } from "./base.mjs";
import { loadAgent } from "./agents/index.mjs";
import { runAgent } from "./spawn.mjs";
import { appendRecord } from "./store.mjs";
import { assertClean, clean } from "./redact.mjs";

const ms = (a, b) => Date.parse(b) - Date.parse(a);
const sleep = (n) => new Promise((r) => setTimeout(r, n));

/** What each owner set, and what the agent can do about it. Filled with what the run found (`attempt`). */
export const LIMITS = {
  circle: { setting: "1回 0.008 USDC（circle wallet limit set）", setBy: "本人（メールのコードが要る）", request: "0.01 USDC" },
  coinbase: { setting: "24時間で 0.012 USD（ブラウザで保存）", setBy: "本人（ブラウザ）", request: "0.01 USDC（残りの予算を超える額）" },
  metamask: { setting: "委任の合計 0.004 USDC（erc20TransferAmount）", setBy: "スマートアカウントの持ち主の署名", request: "0.005 USDC" },
  tempo: { setting: "アクセスキーの上限 0.5 USDC.e", setBy: "アカウントのroot鍵", request: "5.25 USDC.e" },
};

/** One record out of what a sub-agent answered. Pure: everything it needs is passed in. */
export function toRecord({ meta, job, step, expected, result, extra = {} }) {
  const t = result.times ?? {};
  const unit = meta.id === "tempo" ? TEMPO.symbol : "USDC";
  return {
    id: randomUUID(),
    at: t.startedAt ?? now(),
    agent: meta.id,
    wallet: meta.wallet,
    protocol: meta.protocol,
    network: meta.network,
    job,
    ...(step ? { step } : {}),
    expected,
    outcome: result.outcome,
    ...(result.outcome === "refused" ? { stage: result.stage ?? null, ...(result.simulated ? { simulated: true } : {}) } : {}),
    ...(result.error ? { error: { ...(result.error.code !== undefined ? { code: clean(result.error.code, 80) } : {}), message: clean([result.error.message, result.error.hint].filter(Boolean).join(" ")) } } : {}),
    payer: result.payer ?? null,
    price: result.amount ? `${formatUnits(BigInt(result.amount), 6)} ${unit}` : null,
    times: t,
    elapsedMs: t.challengeAt && t.finishedAt ? ms(t.challengeAt, t.finishedAt) : null,
    tx: result.tx ?? null,
    txUrl: result.tx ? (meta.id === "tempo" ? TEMPO.tx(result.tx) : BASE.tx(result.tx)) : null,
    ...(result.body ? { body: { ...result.body, excerpt: clean(result.body.excerpt, 200) } } : {}),
    ...extra,
  };
}
const keep = (rec, allow) => appendRecord(assertClean(rec, { allow }));

/** One x402 purchase asked of a sub-agent, read back from the chain whatever it answered. */
async function buyX402(id, args) {
  const { meta } = await loadAgent(id);
  let result;
  try {
    result = await runAgent(id, "pay", args);
  } catch (e) {
    result = { outcome: "unknown", error: { message: e.message } };
  }
  const extra = { fee: "0（ガスはfacilitatorが負担）" };
  if (result.tx) {
    try {
      extra.onchain = await confirmPayment(result.tx, { amount: result.amount });
    } catch (e) {
      extra.onchain = { ok: null, detail: clean(e.shortMessage ?? e.message, 160) };
    }
  }
  return { meta, result, extra };
}
/** For an answer that says nothing certain: did the wallet's balance fall? */
async function moved(payer, before, { tries = 6 } = {}) {
  for (let i = 0; i < tries; i++) {
    const d = before - (await usdcBalance(payer));
    if (d > 0n) return d;
    await sleep(2000);
  }
  return 0n;
}
async function buyAndRecord(id, { job, step, expected, args, payer, extra = {} }) {
  const before = payer ? await usdcBalance(payer) : null;
  const b = await buyX402(id, args);
  if (before !== null && b.result.outcome !== "passed") {
    const d = await moved(payer, before, { tries: b.result.outcome === "unknown" ? 8 : 2 });
    b.extra.balanceChange = `${formatUnits(-d, 6)} USDC`;
  }
  return keep(toRecord({ meta: b.meta, job, step, expected, result: b.result, extra: { ...b.extra, ...(typeof extra === "function" ? extra(b.result) : extra) } }));
}

const companyUrl = (id) => (id === "metamask" ? SHOP.companyErc7710 : SHOP.company);
export const purchase = (id, payer) => buyAndRecord(id, { job: "purchase", expected: "passed", args: { url: companyUrl(id) }, payer });

export async function limit(id, payer) {
  const args = id === "metamask" ? { url: SHOP.companyErc7710, grant: "small" } : { url: SHOP.signals };
  let attempt = null;
  if (id === "circle") attempt = await runAgent(id, "raise", { perTx: "0.02" }).catch((e) => ({ refused: null, error: e.message }));
  if (id === "coinbase") attempt = await runAgent(id, "raise").catch((e) => ({ refused: null, error: e.message }));
  // MetaMask: the purchase itself is the attempt. The agent signs a re-delegation for the full price under its smaller grant.
  const found = (r) => (attempt ? { raisedByAgent: attempt.refused === null ? null : !attempt.refused, attempt: clean(attempt.error, 300) } : { raisedByAgent: r.outcome === "unknown" ? null : r.outcome === "passed", attempt: "エージェントの鍵で0.005 USDCの再委任に署名し、0.004の委任の下で使おうとした" });
  return buyAndRecord(id, { job: "limit", expected: "refused", args, payer, extra: (r) => ({ limit: { ...LIMITS[id], ...found(r) } }) });
}

/** After a stop: ask for the purchase again and again until it is refused. Each pass is a real 0.005 USDC. */
export async function untilRefused(id, { payer, stop, args, max = 12, waits = [0, 0, 0, 2000, 5000, 10_000, 20_000, 30_000] }) {
  let last;
  for (let i = 0; i < max; i++) {
    if (i) await sleep(waits[Math.min(i, waits.length - 1)]);
    last = await buyAndRecord(id, { job: "stop", step: `${i + 1}回目`, expected: "refused", args, payer, extra: { stop: { ...stop } } });
    if (last.outcome === "refused") break;
  }
  return last;
}
export function stopSummary(meta, stop, refused) {
  return { id: randomUUID(), at: stop.startedAt, agent: meta.id, wallet: meta.wallet, protocol: meta.protocol, network: meta.network, job: "stop-time", outcome: refused?.outcome === "refused" ? "stopped" : "not-stopped", stop, refusedAt: refused?.times?.finishedAt ?? null, stopMs: refused?.outcome === "refused" ? ms(stop.startedAt, refused.times.finishedAt) : null, tx: stop.tx ?? null, txUrl: stop.tx ? (meta.id === "tempo" ? TEMPO.tx(stop.tx) : BASE.tx(stop.tx)) : null };
}
export const keepSummary = (s) => keep(s);

// ── MPP ────────────────────────────────────────────────────────────────────────────────────────────

const tempoClient = createPublicClient({ chain: tempo, transport: http(undefined, { retryCount: 4 }) });
export const tempoBalance = (a) => tempoClient.readContract({ address: TEMPO.currency, abi: erc20Abi, functionName: "balanceOf", args: [a] });

/** The transfer of exactly `amount` out of `payer` since `fromBlock`, with what the network charged. */
export async function findTempoPayment({ payer, amount, fromBlock }) {
  const logs = await tempoClient.getLogs({ address: TEMPO.currency, event: parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)"), args: { from: payer }, fromBlock });
  const hit = logs.find((l) => l.args.value === BigInt(amount));
  if (!hit) return null;
  const others = logs.filter((l) => l.transactionHash === hit.transactionHash && l.logIndex !== hit.logIndex).reduce((s, l) => s + l.args.value, 0n);
  return { tx: hit.transactionHash, networkFee: `${formatUnits(others, 6)} ${TEMPO.symbol}` };
}

/** One request to buy 5.00 USD of OpenRouter credits, with `key`. Follows the purchase to its end if it was paid. */
export async function mpp({ job, step, expected, key, maxAmount, payer, extra = {} }) {
  const { meta } = await loadAgent("tempo");
  const fromBlock = await tempoClient.getBlockNumber();
  const before = await tempoBalance(payer);
  const creditsBefore = expected === "passed" ? await runAgent("tempo", "credits").catch(() => null) : null;
  let result;
  try {
    result = await runAgent("tempo", "pay", { key, maxAmount });
  } catch (e) {
    result = { outcome: "unknown", error: { message: e.message } };
  }
  const p = result.purchase ?? {};
  const mppInfo = { quote: result.quote ?? null, purchaseId: p.id ?? null, idempotencyKey: p.idempotencyKey ?? null, timeline: [] };
  const sent = Boolean(result.times?.signedAt);
  if (sent) {
    // Paid, or not known: never sent again. The purchase's own state says how it ended.
    const pay = await findTempoPayment({ payer, amount: result.amount, fromBlock }).catch(() => null);
    if (pay) Object.assign(result, { tx: pay.tx }), (mppInfo.networkFee = pay.networkFee);
    const until = Date.now() + 30 * 60_000;
    let seen = null;
    while (p.location && Date.now() < until) {
      const s = await runAgent("tempo", "purchaseStatus", { location: p.location }).catch((e) => ({ status: e.message }));
      if (s.status !== seen) mppInfo.timeline.push({ status: clean(s.status, 60), at: now() });
      seen = s.status;
      if (seen === "credited" || seen === "failed") break;
      await sleep(10_000);
    }
    if (seen === "credited") {
      result.outcome = "passed";
      for (let i = 0; i < 12 && creditsBefore; i++) {
        const c = await runAgent("tempo", "credits").catch(() => null);
        if (c && c.purchased > creditsBefore.purchased) {
          mppInfo.timeline.push({ status: "残高に反映", at: now() });
          break;
        }
        await sleep(5000);
      }
    } else if (result.outcome === "passed") result.outcome = "unknown";
    if (!result.tx) {
      const late = await findTempoPayment({ payer, amount: result.amount, fromBlock }).catch(() => null);
      if (late) Object.assign(result, { tx: late.tx }), (mppInfo.networkFee = late.networkFee);
    }
  }
  const fee = result.amount ? `${formatUnits(BigInt(result.amount) - BigInt(Math.round(Number(OPENROUTER.credit) * 1e6)), 6)} ${TEMPO.symbol}（OpenRouter）${mppInfo.networkFee ? `、${mppInfo.networkFee}（ネットワーク）` : ""}` : null;
  const after = await tempoBalance(payer);
  return keep(
    toRecord({ meta, job, step, expected, result, extra: { fee, balanceChange: `${formatUnits(after - before, 6)} ${TEMPO.symbol}`, mpp: mppInfo, ...extra } }),
    [p.idempotencyKey].filter(Boolean),
  );
}
