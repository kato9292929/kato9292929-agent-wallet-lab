import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, erc20Abi } from "viem";
process.env.AGENT_WALLET_LAB_HOME = mkdtempSync(join(tmpdir(), "awl-test-"));
const { BASE, SHOP, TEMPO } = await import("../src/config.mjs");
const { agentDir, readSecret, writeSecret, readRecords, heldStrings } = await import("../src/store.mjs");
const { assertClean, clean } = await import("../src/redact.mjs");
const { readPayment } = await import("../src/base.mjs");
const { envFor, runAgent } = await import("../src/spawn.mjs");
const { toRecord, stopSummary } = await import("../src/jobs.mjs");
const { stageOf, lastJson } = await import("../src/agents/circle.mjs");
const { x402Args, findTx } = await import("../src/agents/coinbase.mjs");
const { checkQuote, LIFI } = await import("../src/operators/fund.mjs");
const { page, publicJson, AGENTS } = await import("../src/site/page.mjs");

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const SECRET = `0x${"ab".repeat(32)}`;
const TX = `0x${"12".repeat(32)}`;

test("a key is stored for its owner only and never leaves in text or a record", () => {
  writeSecret(agentDir("tempo"), "key-x", { key: SECRET, root: A });
  assert.equal(statSync(join(agentDir("tempo"), "key-x.json")).mode & 0o777, 0o600);
  assert.equal(readSecret(agentDir("tempo"), "key-x").key, SECRET);
  assert.ok(!clean(`failed with ${SECRET}`).includes("abab"));
  assert.ok(!clean(`failed with ${SECRET.slice(2)}`).includes("abab"));
  assert.equal(clean("mail a.b@example.com"), "mail [メール]");
  assert.throws(() => assertClean({ error: SECRET.toUpperCase().replace("0X", "0x") }), /secret/);
  assert.throws(() => assertClean({ x: "me@example.com" }), /email/);
  assertClean({ payer: A, tx: TX }); // addresses and transactions are public
});

test("a sub-agent's process gets no key of the parent's or another agent's", () => {
  const env = envFor("circle", { PATH: "/bin", MAINNET_BUYER_BASE_KEY: "k", OPENROUTER_MANAGEMENT_KEY: "o", CDP_API_KEY_SECRET: "c" });
  assert.deepEqual(env, { PATH: "/bin" });
  assert.equal(envFor("tempo", { OPENROUTER_MANAGEMENT_KEY: "o" }).OPENROUTER_MANAGEMENT_KEY, "o");
});
test("a sub-agent's process answers with its error", async () => {
  await assert.rejects(runAgent("circle", "nothing"), /circle cannot nothing/);
  await assert.rejects(runAgent("okx", "pay"));
});

const transfer = (from, to, value, address = BASE.usdc) => ({ address, topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }), data: encodeAbiParameters([{ type: "uint256" }], [value]) });
test("a payment counts only when the shop got the price in USDC", () => {
  const read = (logs, status = "success") => readPayment({ status, blockNumber: 1n, logs }, { amount: "5000" }).ok;
  assert.equal(read([transfer(A, SHOP.payTo, 5000n)]), true);
  assert.equal(read([transfer(A, SHOP.payTo, 4999n)]), false);
  assert.equal(read([transfer(A, B, 5000n)]), false);
  assert.equal(read([transfer(A, SHOP.payTo, 5000n, B)]), false);
  assert.equal(read([transfer(A, SHOP.payTo, 5000n)], "reverted"), false);
});

test("Circle's errors tell where it was stopped", () => {
  assert.equal(stageOf({ message: "Price exceeds --max-amount" }), "agent-code");
  assert.equal(stageOf({ code: "SELLER_REJECTED" }), "facilitator");
  assert.equal(stageOf({ code: "AUTH_REQUIRED" }), "wallet-api");
  assert.deepEqual(lastJson('Warning: x\n{"error":{"code":"A"}}'), { error: { code: "A" } });
});
test("Wallet MCP arguments follow its schema, and an unknown required one stops the call", () => {
  assert.deepEqual(x402Args({ properties: { url: {}, method: {}, maxPayment: { type: "number" } }, required: ["url"] }, { url: "u", maxPayment: "0.02" }), { url: "u", method: "GET", maxPayment: 0.02 });
  assert.throws(() => x402Args({ properties: { url: {}, wallet: {} }, required: ["wallet"] }, { url: "u" }), /wallet/);
  assert.equal(findTx({ payment: { transaction: TX } }), TX);
});

const quote = (o = {}) => ({
  action: { toToken: { address: TEMPO.currency } },
  estimate: { approvalAddress: LIFI, toAmountMin: o.min ?? "9" },
  transactionRequest: {
    to: o.to ?? LIFI,
    chainId: 8453,
    value: o.value ?? "0x0",
    data: `0x12345678${encodeAbiParameters([{ type: "tuple", components: ["bytes32", "string", "string", "address", "address", "address", "uint256", "uint256", "bool", "bool"].map((type, i) => ({ type, name: `f${i}` })) }, { type: "uint256" }], [{ f0: TX, f1: "across", f2: "x", f3: A, f4: o.token ?? BASE.usdc, f5: o.receiver ?? A, f6: o.amount ?? 10n, f7: o.chain ?? 4217n, f8: false, f9: o.call ?? false }, 1n]).slice(2)}`,
  },
});
test("a bridge quote is signed only for this amount, to this recipient", () => {
  const want = { amount: 10n, recipient: A, minOut: 9n };
  assert.equal(checkQuote(quote(), want).to, LIFI);
  for (const bad of [{ to: B }, { value: "0x1" }, { token: B }, { receiver: B }, { amount: 11n }, { chain: 1n }, { call: true }, { min: "8" }]) assert.throws(() => checkQuote(quote(bad), want), undefined, JSON.stringify(Object.keys(bad)));
});

const meta = AGENTS[0];
const times = { startedAt: "2026-12-25T00:00:00.000Z", challengeAt: "2026-12-25T00:00:01.000Z", finishedAt: "2026-12-25T00:00:03.500Z" };
test("records become the page and the JSON, with text escaped", () => {
  const ok = toRecord({ meta, job: "purchase", expected: "passed", result: { outcome: "passed", amount: "5000", payer: A, tx: TX, times }, extra: { fee: "0" } });
  assert.equal(ok.elapsedMs, 2500);
  assert.equal(ok.price, "0.005 USDC");
  const no = toRecord({ meta, job: "limit", expected: "refused", result: { outcome: "refused", stage: "wallet-api", amount: "10000", times, error: { code: "X", message: "<script>alert(1)</script>" } } });
  const sum = stopSummary(meta, { operation: "logout", startedAt: times.startedAt }, { outcome: "refused", times });
  assert.equal(sum.stopMs, 3500);
  const html = page([ok, no, sum]);
  assert.ok(html.includes(BASE.tx(TX)) && html.includes("2.5秒") && html.includes("断られた（ウォレットのAPI）") && html.includes("3.5秒で停止"));
  assert.ok(!html.includes("<script>"));
  assert.equal(publicJson([ok]).records.length, 1);
});
test("the published records hold nothing secret", () => {
  for (const r of readRecords()) assertClean(r, { known: heldStrings(), allow: [r.mpp?.idempotencyKey] });
  assert.ok(!/PRIVATE KEY|eyJ[\w-]{20}/.test(readFileSync(new URL("../data/records.json", import.meta.url), "utf8")));
});
