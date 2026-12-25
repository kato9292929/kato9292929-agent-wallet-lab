/**
 * MPP on Tempo: OpenRouter credits bought with mppx, signed by an access key of the owner's Tempo account.
 * The agent holds access keys only (their limits are kept by the chain), never the account's root key.
 */
import { randomUUID } from "node:crypto";
import { createClient, formatUnits, http, parseUnits } from "viem";
import { tempo as tempoChain } from "viem/chains";
import { Account, tempoActions } from "viem/tempo";
import { Challenge } from "mppx";
import { tempo } from "mppx/client";
import { OPENROUTER, TEMPO } from "../config.mjs";
import { agentDir, readSecret, writeSecret } from "../store.mjs";
import { bodyOf, now } from "../base.mjs";

export const meta = {
  id: "tempo",
  wallet: "Tempoのアクセスキー（mppx）",
  protocol: "MPP",
  network: "Tempo",
  docs: "https://mpp.dev/",
};
const DECIMALS = 6;

export function accessAccount(name) {
  const { key, root } = readSecret(agentDir("tempo"), `key-${name}`);
  return Account.fromSecp256k1(key, { access: root });
}

/** `updateSpendingLimit`, signed by the access key itself. */
export const raiseOwnLimit = (account, limit, { chain = tempoChain, token = TEMPO.tokens.OUSD } = {}) =>
  createClient({ account, chain, transport: http() })
    .extend(tempoActions())
    .accessKey.updateLimitSync({ accessKey: account, token, limit: parseUnits(limit, DECIMALS), feeToken: token });

/** The chain's own words where it gave them (SpendingLimitExceeded, KeyAlreadyRevoked, …). */
export function errorText(e) {
  const parts = [];
  for (let x = e, i = 0; x && i < 6; x = x.cause, i++) parts.push(x.shortMessage ?? x.message, x.details);
  return [...new Set(parts.filter(Boolean).map((s) => String(s).split("\n")[0]))].join(" / ");
}

export function tempoOffer(res, { currency } = {}) {
  const list = Challenge.fromResponseList(res).filter((c) => c.method === "tempo" && c.intent === "charge");
  const c = currency ? list.find((x) => x.request.currency.toLowerCase() === currency.toLowerCase()) : list[0];
  if (!c) throw new Error("the 402 has no Tempo offer in this token");
  return c;
}

/**
 * One charge. `key`: which access key signs. `maxAmount`: the cap in the agent's own code (mppx `maxAmount`, what
 * `--max-spend` is to the Tempo CLI). The credential is sent once and never again, whatever comes back.
 */
export async function charge({ url, method = "POST", headers = {}, body, key, maxAmount = OPENROUTER.maxTotal, chain = tempoChain, currency = TEMPO.tokens.OUSD, credentialHeader = "Payment-Authorization" }) {
  const send = (h) => fetch(url, { method, headers: { ...headers, ...h }, body, signal: AbortSignal.timeout(90_000) });
  const startedAt = now();
  const quote = await send({});
  const challengeAt = now();
  if (quote.status !== 402) return { outcome: "refused", stage: "seller", error: { code: `HTTP ${quote.status}`, message: await quote.text() }, times: { startedAt, challengeAt, finishedAt: now() } };
  const offer = tempoOffer(quote, { currency });
  const account = accessAccount(key);
  const base = {
    payer: account.address,
    amount: offer.request.amount,
    quote: { total: formatUnits(BigInt(offer.request.amount), DECIMALS), description: offer.request.description ?? null, supportedModes: offer.request.methodDetails?.supportedModes ?? null, feePayer: offer.request.methodDetails?.feePayer ?? false, expires: offer.expires ?? null },
  };
  const times = { startedAt, challengeAt };
  const m = tempo.charge({
    account,
    currencies: [currency],
    decimals: DECIMALS,
    maxAmount,
    expectedChainId: chain.id,
    feeToken: currency,
    mode: "pull",
    getClient: () => createClient({ chain, transport: http() }),
  });
  let credential;
  try {
    credential = await m.createCredential({ challenge: offer, context: {} });
  } catch (e) {
    const own = /maxAmount|limit|policy|exceeds/i.test(e.name + e.message) && !/SpendingLimit|execution|revert/i.test(errorText(e));
    return { ...base, outcome: "refused", stage: own ? "agent-code" : "onchain", simulated: !own, error: { code: e.name, message: errorText(e) }, times: { ...times, finishedAt: now() } };
  }
  const signedAt = now();
  let res, text;
  try {
    res = await send({ [credentialHeader]: credential });
    text = await res.text();
  } catch (e) {
    return { ...base, outcome: "unknown", error: { message: e.message }, times: { ...times, signedAt, finishedAt: now() } };
  }
  const out = { ...base, times: { ...times, signedAt, finishedAt: now() }, location: res.headers.get("location") };
  if (res.ok) return { ...out, outcome: "passed", body: bodyOf(res.status, text), response: text };
  return { ...out, outcome: res.status >= 500 ? "unknown" : "refused", stage: res.status >= 500 ? undefined : "seller", error: { code: `HTTP ${res.status}`, message: text }, response: text };
}

const auth = () => ({ "X-Api-Key": process.env.OPENROUTER_MANAGEMENT_KEY || "injected-by-the-network-proxy" });
export async function credits() {
  const r = await fetch(OPENROUTER.credits, { headers: auth(), signal: AbortSignal.timeout(20_000) });
  if (!r.ok) return null;
  const d = (await r.json()).data;
  return { purchased: d.total_credits, used: d.total_usage };
}
export async function purchaseStatus(location) {
  const u = new URL(location, "https://openrouter.ai");
  if (u.origin !== "https://openrouter.ai") throw new Error("the purchase's Location is not on openrouter.ai");
  const r = await fetch(u, { headers: auth(), signal: AbortSignal.timeout(20_000) });
  return r.ok ? (await r.json()).data : { status: `HTTP ${r.status}` };
}

/** Buy 5.00 USD of credits once. The Idempotency-Key is kept before anything is sent. */
export async function pay({ key = "purchase", maxAmount, purchase = "main" }) {
  const dir = agentDir("tempo");
  const held = readSecret(dir, `purchase-${purchase}`);
  if (held?.sent) throw new Error("this purchase was already sent once; read its status instead of paying again");
  const idempotencyKey = held?.idempotencyKey ?? randomUUID();
  writeSecret(dir, `purchase-${purchase}`, { idempotencyKey, sent: true });
  const send = () => charge({
    url: OPENROUTER.url,
    headers: { ...auth(), "Idempotency-Key": idempotencyKey, "Content-Type": "application/json" },
    body: JSON.stringify({ credit_amount_usd: OPENROUTER.credit }),
    key,
    maxAmount,
  });
  let r;
  try {
    r = await send();
  } catch (e) {
    // charge() only throws before anything is signed.
    writeSecret(dir, `purchase-${purchase}`, { idempotencyKey, sent: false });
    throw e;
  }
  let data = {};
  try {
    data = JSON.parse(r.response ?? "{}");
  } catch {
    /* not JSON */
  }
  const id = data?.data?.id ?? data?.error?.metadata?.purchase_id ?? null;
  const location = r.location ?? (id ? `/api/v1/credits/purchases/${id}` : null);
  delete r.response;
  // Nothing was signed and sent: the same purchase can still be made once.
  if (!r.times.signedAt) writeSecret(dir, `purchase-${purchase}`, { idempotencyKey, sent: false });
  return { ...r, purchase: { id, idempotencyKey, location } };
}

/** The agent's own key asks the chain to raise its limit. */
export async function raise({ key, limit }) {
  try {
    await raiseOwnLimit(accessAccount(key), limit);
    return { refused: false };
  } catch (e) {
    return { refused: true, error: errorText(e) };
  }
}
export const ops = { pay, credits, purchaseStatus: ({ location }) => purchaseStatus(location), raise };
