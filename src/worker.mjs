/** One sub-agent's process: does one thing with its own wallet and hands the result to the parent. */
import { loadAgent } from "./agents/index.mjs";

const [id, op, args] = process.argv.slice(2);
try {
  const { ops } = await loadAgent(id);
  if (!Object.hasOwn(ops, op)) throw new Error(`${id} cannot ${op}`);
  process.send({ ok: true, value: (await ops[op](JSON.parse(args))) ?? null }, () => process.exit(0));
} catch (e) {
  process.send({ ok: false, error: e.message }, () => process.exit(1));
}
