/**
 * Keys and records. Keys live outside the repository, one folder per sub-agent (0700, files 0600). A worker process
 * is given its own agent's folder only; what the owner of the wallet holds (limits, stop) is under `owner/`.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const HOME = process.env.AGENT_WALLET_LAB_HOME || join(homedir(), ".agent-wallet-lab");
export const agentDir = (id) => join(HOME, "agents", id);
export const ownerDir = (id) => join(HOME, "owner", id);

export function writeSecret(dir, name, value) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = join(dir, `${name}.json`);
  writeFileSync(`${f}.tmp`, JSON.stringify(value, null, 1), { mode: 0o600 });
  chmodSync(`${f}.tmp`, 0o600);
  renameSync(`${f}.tmp`, f);
}
export function readSecret(dir, name) {
  const f = join(dir, `${name}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}
/** Read `name`, or make it once with `make()`. */
export function secret(dir, name, make) {
  const v = readSecret(dir, name);
  if (v) return v;
  const made = make();
  writeSecret(dir, name, made);
  return made;
}

/** Every string held under HOME, for the leak check (lib redact). */
export function heldStrings(dir = HOME) {
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (v) => {
    if (typeof v === "string") out.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...heldStrings(p));
    else if (n.endsWith(".json")) {
      try {
        walk(JSON.parse(readFileSync(p, "utf8")));
      } catch {
        /* not JSON: nothing of ours */
      }
    }
  }
  return out;
}

export const RECORDS = fileURLToPath(new URL("../data/records.json", import.meta.url));
export const readRecords = (file = RECORDS) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []);
export function appendRecord(rec, file = RECORDS) {
  const all = readRecords(file);
  all.push(rec);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(all, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return rec;
}
