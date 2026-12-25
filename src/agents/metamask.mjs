/**
 * MetaMask Smart Accounts Kit: x402 `exact` paid with an ERC-7710 delegation on Base.
 * The owner's smart account holds the USDC and delegates to the agent's own key under a cap
 * (src/operators/metamask.mjs). The agent holds that key and the signed delegation, never the owner's key.
 */
import { privateKeyToAccount } from "viem/accounts";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { x402Erc7710Client } from "@metamask/x402";
import { createx402DelegationProvider } from "@metamask/smart-accounts-kit/experimental";
import { BASE } from "../config.mjs";
import { agentDir, readSecret } from "../store.mjs";
import { bodyOf, challenge, now, unb64 } from "../base.mjs";

export const meta = {
  id: "metamask",
  wallet: "MetaMask Smart Accounts Kit（ERC-7710）",
  protocol: "x402",
  network: "Base",
  docs: "https://docs.metamask.io/smart-accounts-kit/",
};

export function payloadClient({ key, permissionContext }) {
  const account = privateKeyToAccount(key);
  const provider = createx402DelegationProvider({ account, parentPermissionContext: permissionContext, expirySeconds: 300 });
  const client = new x402Client().register("eip155:*", new x402Erc7710Client({ delegationProvider: provider }));
  // This cap is the agent's own code (it can rewrite it); the one being measured is in the delegation.
  client.setSpendControls({ allowedAssets: [{ asset: BASE.usdc, network: BASE.network, maxAmountPerPayment: "20000" }] });
  return new x402HTTPClient(client);
}

/** `grant`: which delegation to spend from ("purchase", or "small": the one capped under the price). */
export async function pay({ url, grant = "purchase" }) {
  const { key } = readSecret(agentDir("metamask"), "key");
  const g = readSecret(agentDir("metamask"), `grant-${grant}`);
  const c = await challenge(url);
  const base = { payer: g.delegator, amount: c.offer.amount };
  const http = payloadClient({ key, permissionContext: g.permissionContext });
  let headers;
  try {
    headers = http.encodePaymentSignatureHeader(await http.createPaymentPayload(c.required));
  } catch (e) {
    return { ...base, outcome: "refused", stage: "agent-code", error: { message: e.message }, times: { startedAt: c.startedAt, challengeAt: c.challengeAt, finishedAt: now() } };
  }
  let res, text;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(90_000) });
    text = await res.text();
  } catch (e) {
    return { ...base, outcome: "unknown", error: { message: e.message }, times: { startedAt: c.startedAt, challengeAt: c.challengeAt, finishedAt: now() } };
  }
  const times = { startedAt: c.startedAt, challengeAt: c.challengeAt, finishedAt: now() };
  if (res.ok) {
    const receipt = res.headers.get("payment-response");
    return { ...base, times, outcome: "passed", tx: receipt ? unb64(receipt).transaction : null, body: bodyOf(res.status, text) };
  }
  const again = res.headers.get("payment-required");
  const reason = again ? unb64(again).error : text;
  // 402 with a new challenge: MetaMask's facilitator simulated the redemption and refused it. 503: its settle failed.
  return { ...base, times, outcome: res.status === 402 ? "refused" : "unknown", stage: res.status === 402 ? "facilitator" : undefined, error: { code: `HTTP ${res.status}`, message: reason } };
}

export const ops = { pay };
