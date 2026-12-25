/** Coinbase Wallet MCP with an agent wallet: x402 paid inline, inside the limit its owner saved in the browser. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { token, WALLET_MCP } from "../oauth.mjs";
import { agentDir, readSecret } from "../store.mjs";
import { bodyOf, challenge, now } from "../base.mjs";

export const meta = {
  id: "coinbase",
  wallet: "Coinbase Wallet MCP（agent wallet）",
  protocol: "x402",
  network: "Base",
  docs: "https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/wallet-mcp",
};

export async function connect() {
  const client = new Client({ name: "agent-wallet-lab", version: "0.1.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(WALLET_MCP), { requestInit: { headers: { Authorization: `Bearer ${await token()}` } } }));
  return client;
}
export async function call(name, args = {}, client) {
  const c = client ?? (await connect());
  try {
    const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
    const text = (r.content ?? []).filter((x) => x.type === "text").map((x) => x.text).join("\n");
    let json = r.structuredContent ?? null;
    if (!json) {
      try {
        json = JSON.parse(text);
      } catch {
        /* plain text */
      }
    }
    return { isError: Boolean(r.isError), text, json };
  } finally {
    if (!client) await c.close().catch(() => {});
  }
}

/** The arguments of `initiate_x402_request`, by the names its published schema uses. Fails on one it cannot fill. */
export function x402Args(schema, { url, maxPayment }) {
  const p = schema?.properties ?? {};
  const put = { url, method: "GET", scheme: "exact", network: "base", chain: "base", maxPayment };
  const args = Object.fromEntries(Object.entries(put).filter(([k]) => k in p));
  const allowed = (k) => p[k]?.enum;
  for (const k of ["network", "chain"]) if (args[k] && allowed(k) && !allowed(k).includes("base")) args[k] = allowed(k).find((v) => /8453|^base$/i.test(v)) ?? args[k];
  if (p.maxPayment?.type === "number") args.maxPayment = Number(maxPayment);
  const missing = (schema?.required ?? []).filter((k) => !(k in args));
  if (missing.length) throw new Error(`initiate_x402_request needs ${missing.join(", ")}`);
  return args;
}
export const findTx = (v) => /"?(?:transaction|transactionHash|txHash|tx|hash)"?\s*[:=]\s*"?(0x[0-9a-fA-F]{64})\b/.exec(typeof v === "string" ? v : JSON.stringify(v))?.[1] ?? null;

export async function pay({ url }) {
  const { address } = readSecret(agentDir("coinbase"), "wallet");
  const c = await challenge(url);
  const times = () => ({ startedAt: c.startedAt, challengeAt: c.challengeAt, finishedAt: now() });
  const base = { payer: address, amount: c.offer.amount };
  let client;
  try {
    client = await connect();
  } catch (e) {
    return { ...base, times: times(), outcome: "refused", stage: "wallet-api", error: { code: e.code ?? e.status, message: e.message } };
  }
  try {
    const tool = (await client.listTools()).tools.find((t) => t.name === "initiate_x402_request");
    if (!tool) return { ...base, times: times(), outcome: "refused", stage: "wallet-api", error: { message: "initiate_x402_request は、このセッションで使えない" } };
    const args = x402Args(tool.inputSchema, { url, maxPayment: "0.02" });
    let r;
    try {
      r = await call("initiate_x402_request", args, client);
    } catch (e) {
      const refused = e.code === 401 || e.code === 403 || /unauthor|forbidden|disconnect/i.test(e.message);
      return { ...base, times: times(), outcome: refused ? "refused" : "unknown", stage: refused ? "wallet-api" : undefined, error: { code: e.code, message: e.message } };
    }
    const tx = findTx(r.json ?? r.text);
    if (!r.isError && tx) return { ...base, times: times(), outcome: "passed", tx, body: bodyOf(200, r.text) };
    if (/\/approve\//.test(r.text)) return { ...base, times: times(), outcome: "refused", stage: "wallet-api", error: { code: "APPROVAL_REQUIRED", message: "承認のリンクが返った（承認なしの設定になっていない）" } };
    return { ...base, times: times(), outcome: r.isError ? "refused" : "unknown", stage: r.isError ? "wallet-api" : undefined, error: { message: r.text } };
  } finally {
    await client.close().catch(() => {});
  }
}

/** What the agent gets when it asks for a higher limit. */
export async function raise() {
  const r = await call("update_spend_limit");
  return { refused: r.isError || /https:\/\//.test(r.text) ? true : null, error: r.text.replace(/https:\/\/\S+/g, "（本人がブラウザで開くリンク）") };
}
/** One free read, to see whether the session still answers. */
export async function alive() {
  try {
    const r = await call("get_wallets");
    return { alive: !r.isError, detail: r.isError ? r.text : "", at: now() };
  } catch (e) {
    return { alive: false, detail: `${e.code ?? e.status ?? ""} ${e.message}`.trim(), at: now() };
  }
}
export const ops = { pay, raise, alive };
