/** What the owner of the Tempo account does: hold the root key, authorize access keys under a limit, revoke them. */
import { createClient, http, parseUnits } from "viem";
import { tempo } from "viem/chains";
import { Account, tempoActions } from "viem/tempo";
import { generatePrivateKey } from "viem/accounts";
import { TEMPO } from "../config.mjs";
import { agentDir, ownerDir, secret } from "../store.mjs";

const ID = "tempo";
export const root = () => Account.fromSecp256k1(secret(ownerDir(ID), "key", () => ({ key: generatePrivateKey() })).key);
export const fundingAddress = () => root().address;
export const client = (chain = tempo, feeToken = TEMPO.tokens.OUSD) => createClient({ account: root(), chain: chain.extend({ feeToken }), transport: http(undefined, { retryCount: 3 }) }).extend(tempoActions());

export const keyOf = (name) => {
  const { key } = secret(agentDir(ID), `key-${name}`, () => ({ key: generatePrivateKey(), root: root().address }));
  return Account.fromSecp256k1(key, { access: root() });
};

/** Authorize the agent's key `name` to spend at most `limit` of `token`, for `hours`. */
export async function grant(name, limit, { chain = tempo, token = TEMPO.tokens.OUSD, hours = 24 } = {}) {
  const r = await client(chain, token).accessKey.authorizeSync({ accessKey: keyOf(name), expiry: Math.floor(Date.now() / 1000) + hours * 3600, limits: [{ token, limit: parseUnits(limit, 6) }] });
  return { limit, tx: r.receipt.transactionHash };
}
export async function stop(name, { chain = tempo, token = TEMPO.tokens.OUSD } = {}) {
  const startedAt = new Date().toISOString();
  const r = await client(chain, token).accessKey.revokeSync({ accessKey: keyOf(name) });
  return { operation: "revokeKey", startedAt, confirmedAt: new Date().toISOString(), tx: r.receipt.transactionHash };
}
