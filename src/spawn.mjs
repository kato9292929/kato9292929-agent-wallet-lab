/** Starts a sub-agent's process with nothing of the parent's environment but the network settings and its own key. */
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const COMMON = ["PATH", "HOME", "TMPDIR", "LANG", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "NODE_OPTIONS", "NODE_USE_ENV_PROXY", "BASE_RPC_URL", "AGENT_WALLET_LAB_HOME"];
const OWN = { tempo: ["OPENROUTER_MANAGEMENT_KEY"] };
export const envFor = (id, env = process.env) => Object.fromEntries([...COMMON, ...(OWN[id] ?? [])].filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));

export function runAgent(id, op, args = {}, { timeout = 200_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL("./worker.mjs", import.meta.url)), [id, op, JSON.stringify(args)], { env: envFor(id), stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const timer = setTimeout(() => (child.kill(), reject(new Error(`${id} ${op}: no answer in ${timeout / 1000}s`))), timeout);
    let got = false;
    child.on("message", (m) => {
      got = true;
      clearTimeout(timer);
      if (m.ok) resolve(m.value);
      else reject(new Error(m.error));
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (!got) reject(new Error(`${id} ${op}: ended (${code}) without an answer`));
    });
  });
}
