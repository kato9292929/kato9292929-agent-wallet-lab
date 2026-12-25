/**
 * The sub-agents. One entry per wallet: adding a wallet (OKX, …) is one file here and one in src/operators.
 * An agent module exports `meta` and `ops` (`pay` and what else it can do by itself), and runs in a process of its own.
 */
export const AGENTS = {
  circle: () => import("./circle.mjs"),
  coinbase: () => import("./coinbase.mjs"),
  metamask: () => import("./metamask.mjs"),
  tempo: () => import("./tempo.mjs"),
};
export const loadAgent = async (id) => {
  if (!AGENTS[id]) throw new Error(`unknown agent ${id}`);
  return AGENTS[id]();
};
