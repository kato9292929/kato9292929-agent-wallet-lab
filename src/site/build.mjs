/** public/index.html and public/records.json out of data/records.json. */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readRecords } from "../store.mjs";
import { page, publicJson } from "./page.mjs";

const out = fileURLToPath(new URL("../../public/", import.meta.url));
mkdirSync(out, { recursive: true });
const records = readRecords();
writeFileSync(`${out}index.html`, page(records));
writeFileSync(`${out}records.json`, `${JSON.stringify(publicJson(records), null, 2)}\n`);
console.log(`${records.length} records`);
