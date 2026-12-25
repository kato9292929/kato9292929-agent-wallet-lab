/**
 * Signing in to Coinbase's Wallet MCP from a machine without the owner's browser: this prints the approval page's
 * URL, the owner approves there and hands back the address their browser ends on (it fails to load: that is fine).
 * The code in it is useless without the PKCE verifier kept here.
 */
import { createHash, randomBytes } from "node:crypto";
import { agentDir, readSecret, writeSecret } from "./store.mjs";

export const WALLET_MCP = "https://wallet-mcp.coinbase.com";
const REDIRECT = "http://localhost:8976/callback";
const dir = () => agentDir("coinbase");
const form = (o) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o), signal: AbortSignal.timeout(20_000) });

export async function begin() {
  const reg = await fetch(`${WALLET_MCP}/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Agent Wallet Lab", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "agent_wallet:transact" }),
  });
  if (!reg.ok) throw new Error(`register: HTTP ${reg.status}`);
  const { client_id } = await reg.json();
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  writeSecret(dir(), "oauth", { client_id, verifier, state });
  const q = new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, scope: "agent_wallet:transact", state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: WALLET_MCP });
  return `${WALLET_MCP}/authorize?${q}`;
}
export async function finish(returned) {
  const held = readSecret(dir(), "oauth");
  const u = new URL(returned);
  if (u.searchParams.get("error")) throw new Error(`refused: ${u.searchParams.get("error")}`);
  if (u.searchParams.get("state") !== held.state) throw new Error("this address belongs to another sign-in");
  const r = await fetch(`${WALLET_MCP}/token`, form({ grant_type: "authorization_code", code: u.searchParams.get("code"), redirect_uri: REDIRECT, client_id: held.client_id, code_verifier: held.verifier, resource: WALLET_MCP }));
  if (!r.ok) throw new Error(`token: HTTP ${r.status}`);
  save(held.client_id, await r.json());
}
function save(client_id, t, before) {
  writeSecret(dir(), "session", { client_id, access_token: t.access_token, refresh_token: t.refresh_token ?? before?.refresh_token, expires_at: Date.now() + (t.expires_in ?? 3600) * 1000 });
}
/** A live access token. `refreshed: false` with an error when the session was ended (Disconnect). */
export async function token() {
  const s = readSecret(dir(), "session");
  if (!s) throw new Error("not signed in to Wallet MCP");
  if (s.expires_at - Date.now() > 60_000) return s.access_token;
  const r = await fetch(`${WALLET_MCP}/token`, form({ grant_type: "refresh_token", refresh_token: s.refresh_token, client_id: s.client_id, resource: WALLET_MCP }));
  if (!r.ok) throw Object.assign(new Error(`refresh refused: HTTP ${r.status}`), { status: r.status });
  save(s.client_id, await r.json(), s);
  return readSecret(dir(), "session").access_token;
}
