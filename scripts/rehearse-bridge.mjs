/** No money: the move of 5.45 USDC from Base to Tempo, quoted for real and run in an eth_call with the balance overridden. */
import { encodeAbiParameters, keccak256, pad, parseUnits, toHex } from "viem";
import { BASE } from "../src/config.mjs";
import { publicClient } from "../src/base.mjs";
import { checkQuote, LIFI, quoteToTempo } from "../src/operators/fund.mjs";

const from = "0x1111111111111111111111111111111111111112";
const recipient = "0x1111111111111111111111111111111111111113";
const amount = parseUnits("5.45", 6);
const slot = (a, s) => keccak256(encodeAbiParameters([{ type: "address" }, { type: typeof s === "bigint" ? "uint256" : "bytes32" }], [a, s]));
const q = await quoteToTempo(recipient, amount, from);
const tx = checkQuote(q, { amount, recipient, minOut: parseUnits("5.30", 6) });
console.log(q.tool, "delivers at least", q.estimate.toAmountMin);
const value = pad(toHex(amount), { size: 32 });
const stateOverride = [{ address: BASE.usdc, stateDiff: [{ slot: slot(from, 9n), value }, { slot: slot(LIFI, slot(from, 10n)), value }] }];
await publicClient.call({ account: from, ...tx, stateOverride });
console.log("the deposit passes");
