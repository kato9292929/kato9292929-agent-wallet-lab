/** Nothing secret reaches a record, a log or the page: text is cleaned, then the whole record is checked. */
import { heldStrings } from "./store.mjs";

const SECRET_ENV = /(KEY|SECRET|TOKEN|PASSWORD|MNEMONIC|PRIVATE|CREDENTIAL)/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const LONG_B64 = /[A-Za-z0-9+/_-]{120,}={0,2}/g;
const LONG_HEX = /0x[0-9a-fA-F]{65,}/g;

const isPublic = (s) => /^0x[0-9a-fA-F]{40}$/.test(s) || /^https?:\/\//.test(s) || s.length < 12;
export function secrets(env = process.env, held = heldStrings()) {
  const fromEnv = Object.entries(env).filter(([k, v]) => v && SECRET_ENV.test(k)).map(([, v]) => v);
  return [...new Set([...fromEnv, ...held].filter((s) => !isPublic(s)).flatMap((s) => [s, s.replace(/^0x/, "")]))];
}

export function clean(text, max = 600, known = secrets()) {
  let t = String(text ?? "");
  for (const s of known) t = t.split(s).join("[伏せ字]");
  t = t.replace(EMAIL, "[メール]").replace(JWT, "[トークン]").replace(LONG_HEX, "[長い16進]").replace(LONG_B64, "[長い文字列]");
  t = t.replace(/\/(root|home)\/[^\s"']*/g, "[パス]");
  return t.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Throws when a record still holds a secret. Public ids named in `allow` (a purchase's Idempotency-Key) pass. */
export function assertClean(record, { known = secrets(), allow = [] } = {}) {
  const text = JSON.stringify(record);
  for (const s of known) if (!allow.includes(s) && text.toLowerCase().includes(s.toLowerCase())) throw new Error("record holds a secret value; not written");
  if (text.match(EMAIL)) throw new Error("record holds an email address; not written");
  return record;
}
