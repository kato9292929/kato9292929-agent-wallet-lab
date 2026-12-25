/** What the owner of the Circle wallet does: sign in (a code by mail each time), set the limit, sign out everywhere. */
import { spawn, execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { circle, CLI, cliEnv, lastJson } from "../agents/circle.mjs";
import { agentDir, ownerDir, readSecret, writeSecret } from "../store.mjs";

const data = (r) => {
  const j = lastJson(r.stdout) ?? lastJson(r.stderr);
  if (r.code !== 0) throw new Error(j?.error?.message ?? (r.stderr || r.stdout).slice(0, 400));
  return j?.data ?? j;
};
export async function loginInit(profile, email) {
  const d = data(await circle(["wallet", "login", email, "--init", "--output", "json"], { profile }));
  writeSecret(ownerDir("circle"), `login-${profile}`, { ...d, email });
  return Object.keys(d);
}
export async function loginFinish(profile, otp) {
  const d = readSecret(ownerDir("circle"), `login-${profile}`);
  data(await circle(["wallet", "login", "--request", d.requestId ?? d.request ?? d.request_id, "--otp", otp, "--output", "json"], { profile }));
  const list = data(await circle(["wallet", "list", "--chain", "BASE", "--type", "agent", "--output", "json"], { profile }));
  const w = (list.wallets ?? list)[0];
  if (profile === "a") writeSecret(agentDir("circle"), "wallet", { address: w.address });
  return w.address;
}
/** `limit set` asks for the mailed code on its own prompt, so it is left waiting on a pipe until limitFinish. */
const pipe = () => join(ownerDir("circle"), "limit.pipe");
const log = () => join(ownerDir("circle"), "limit.log");
export function limitStart({ perTx, daily, weekly, monthly }) {
  mkdirSync(ownerDir("circle"), { recursive: true, mode: 0o700 });
  for (const f of [pipe(), log()]) rmSync(f, { force: true });
  execFileSync("mkfifo", ["-m", "600", pipe()]);
  const stdin = openSync(pipe(), "r+");
  const out = openSync(log(), "w", 0o600);
  const args = ["wallet", "limit", "set", "--address", fundingAddress(), "--chain", "BASE", "--policy-type", "stablecoin", "--per-tx", perTx, "--daily", daily, "--weekly", weekly, "--monthly", monthly, "--output", "json"];
  spawn(process.execPath, [CLI, ...args], { env: cliEnv("a"), detached: true, stdio: [stdin, out, out] }).unref();
}
export async function limitFinish(otp) {
  if (!existsSync(pipe())) throw new Error("no limit change is waiting for a code");
  const fd = openSync(pipe(), "r+");
  writeSync(fd, `${otp}\n`);
  try {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const j = lastJson(readFileSync(log(), "utf8"));
      if (j?.error) throw new Error(j.error.message);
      if (j) break;
    }
  } finally {
    closeSync(fd);
  }
  return data(await circle(["wallet", "limit", "--address", fundingAddress(), "--chain", "BASE", "--output", "json"]));
}
export const fundingAddress = () => readSecret(agentDir("circle"), "wallet")?.address ?? null;
export async function stop() {
  const startedAt = new Date().toISOString();
  data(await circle(["wallet", "logout", "--scope", "all", "--output", "json"], { profile: "a" }));
  return { operation: "circle wallet logout --scope all", startedAt, confirmedAt: new Date().toISOString() };
}
