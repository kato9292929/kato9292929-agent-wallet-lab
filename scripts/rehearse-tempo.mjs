/** No money: an MPP seller on this machine, charging on the Tempo testnet, bought from with access keys. */
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.AGENT_WALLET_LAB_HOME = mkdtempSync(join(tmpdir(), "awl-"));
const { tempoModerato } = await import("viem/chains");
const { Mppx, tempo } = await import("mppx/server");
const op = await import("../src/operators/tempo.mjs");
const { charge, errorText, raiseOwnLimit } = await import("../src/agents/tempo.mjs");
const { TEMPO } = await import("../src/config.mjs");
const chain = tempoModerato;
const c = op.client(chain);
const funded = await c.faucet.fundSync({ account: op.root() });
console.log("faucet", funded.length ?? typeof funded);
const token = TEMPO.tokens.OUSD; // the faucet gives it, at the same address as on mainnet
const opts = { chain, token };
const step = async (name, f) => {
  const t = Date.now();
  try {
    const r = await f();
    console.log(name, "→", JSON.stringify(r, (k, v) => (typeof v === "bigint" ? String(v) : v)).slice(0, 700), `${Date.now() - t}ms`);
  } catch (e) {
    console.log(name, "✗", e.name, errorText(e).slice(0, 500), `${Date.now() - t}ms`);
  }
};
await step("grant small", () => op.grant("small", "0.5", opts));
await step("grant stopped", () => op.grant("stopped", "6", opts));
await step("grant purchase", () => op.grant("purchase", "6", opts));
const mppx = Mppx.create({ secretKey: "rehearsal-only-rehearsal-only-rehearsal-only", methods: [tempo.charge({ currencies: [token], recipient: "0x000000000000000000000000000000000000dEaD", testnet: true })] });
const server = createServer(async (req, res) => {
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
  const r = await mppx.charge({ amount: "5.25", decimals: 6 })(new globalThis.Request(`http://localhost${req.url}`, { method: req.method, headers }));
  const out = r.status === 402 ? r.challenge : r.withReceipt(Response.json({ data: { id: "rehearsal" } }, { status: 202 }));
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(await out.text());
}).listen(3480);
const buy = (key, maxAmount) => charge({ url: "http://localhost:3480/", key, maxAmount, chain, currency: token, credentialHeader: "Authorization" });
await step("own cap 1", () => buy("purchase", "1"));
await step("small key", () => buy("small"));
await step("small key raises its limit", () => raiseOwnLimit(op.keyOf("small"), "6", opts));
await step("revoke", () => op.stop("stopped", opts));
await step("stopped key", () => buy("stopped"));
await step("purchase key", () => buy("purchase"));
server.close();
