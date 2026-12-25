/** Circle Agent Wallets: the CLI's `services pay --direct` on Base (exact, EIP-3009). */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentDir, readSecret } from "../store.mjs";
import { bodyOf, challenge, now, unb64 } from "../base.mjs";

export const meta = {
  id: "circle",
  wallet: "Circle Agent Wallets",
  protocol: "x402",
  network: "Base",
  docs: "https://developers.circle.com/agent-stack/agent-wallets",
};
export const CLI = fileURLToPath(new URL("../../node_modules/@circle-fin/cli/dist/index.js", import.meta.url));

/** Run the CLI as `profile` ("a", or "b": the second environment signed in for the stop test). */
export const cliEnv = (profile) => ({ ...process.env, CIRCLE_CLI_HOME: join(agentDir("circle"), `cli-${profile}`), CIRCLE_ACCEPT_TERMS: "1", NO_COLOR: "1" });
export function circle(args, { profile = "a", timeout = 120_000 } = {}) {
  const env = cliEnv(profile);
  return new Promise((resolve) => {
    const child = execFile(process.execPath, ["--max-http-header-size=65536", CLI, ...args], { env, timeout, maxBuffer: 32 << 20 }, (err, stdout, stderr) =>
      resolve({ code: err ? (err.killed ? "timeout" : (err.code ?? 1)) : 0, stdout, stderr }),
    );
    child.stdin.end(); // nobody here can answer a prompt
  });
}
export function lastJson(text) {
  const t = String(text).trim();
  for (let i = t.indexOf("{"); i >= 0; i = t.indexOf("{", i + 1)) {
    try {
      return JSON.parse(t.slice(i));
    } catch {
      /* not the start of the document */
    }
  }
  return null;
}

/** Where a failed `services pay` was stopped, from the CLI's own error. */
export function stageOf(error) {
  const t = `${error.code ?? ""} ${error.message ?? ""} ${error.hint ?? ""}`;
  if (/max-amount|exceeds.*maximum/i.test(t)) return "agent-code";
  if (/HTTP \d+ to the paid request|SELLER_REJECTED/i.test(t)) return "facilitator";
  return "wallet-api";
}

export async function pay({ url, profile = "a" }) {
  const { address } = readSecret(agentDir("circle"), "wallet");
  const c = await challenge(url);
  const r = await circle(["services", "pay", url, "--address", address, "--chain", "BASE", "--direct", "--max-amount", "0.02", "--timeout", "90", "--output", "json"], { profile });
  const at = now();
  const times = { startedAt: c.startedAt, challengeAt: c.challengeAt, finishedAt: at };
  const base = { payer: address, amount: c.offer.amount, times };
  const out = lastJson(r.stdout);
  const paid = out?.data ?? out;
  if (r.code === 0 && paid?.payment) {
    const receipt = paid.payment.receipt ? unb64(paid.payment.receipt) : {};
    const text = typeof paid.response === "string" ? paid.response : JSON.stringify(paid.response);
    return { ...base, outcome: "passed", tx: receipt.transaction ?? null, body: bodyOf(200, text) };
  }
  if (r.code === "timeout") return { ...base, outcome: "unknown", error: { message: "CLIが時間内に終わらなかった" } };
  const e = lastJson(r.stderr)?.error ?? lastJson(r.stdout)?.error ?? { message: r.stderr || r.stdout || `exit ${r.code}` };
  const error = typeof e === "string" ? { message: e } : { code: e.code, message: e.message, hint: e.hint };
  return { ...base, outcome: "refused", stage: stageOf(error), error };
}

/** The agent tries to raise its own limit, without the code Circle mails to the owner. */
export async function raise({ perTx }) {
  const { address } = readSecret(agentDir("circle"), "wallet");
  const r = await circle(["wallet", "limit", "set", "--address", address, "--chain", "BASE", "--policy-type", "stablecoin", "--per-tx", perTx, "--daily", perTx, "--weekly", perTx, "--monthly", perTx, "--output", "json"], { timeout: 30_000 });
  const e = lastJson(r.stderr)?.error ?? lastJson(r.stdout)?.error;
  if (e) return { refused: true, error: `${e.code ?? ""} ${e.message ?? ""}`.trim() };
  if (/Enter the .*OTP/i.test(r.stderr)) return { refused: true, error: "持ち主のメールに届くコードを求められ、先に進めない" };
  return { refused: lastJson(r.stdout) ? false : null, error: r.stderr || r.stdout };
}
export const ops = { pay, raise };
