/** The parent's commands, in the order of docs/runbook.md. Prints addresses, balances and results, never a key. */
import { AGENTS } from "./agents/index.mjs";
import * as jobs from "./jobs.mjs";
import * as fund from "./operators/fund.mjs";
import * as circleOwner from "./operators/circle.mjs";
import * as metamaskOwner from "./operators/metamask.mjs";
import * as tempoOwner from "./operators/tempo.mjs";
import { SHOP } from "./config.mjs";
import { begin, finish } from "./oauth.mjs";
import { call } from "./agents/coinbase.mjs";
import { agentDir, readSecret, writeSecret } from "./store.mjs";
import { runAgent } from "./spawn.mjs";
import { clean } from "./redact.mjs";
import { loadAgent } from "./agents/index.mjs";

const [cmd, ...a] = process.argv.slice(2);
const address = (id) => ({ circle: circleOwner.fundingAddress, metamask: metamaskOwner.fundingAddress, tempo: tempoOwner.fundingAddress, coinbase: () => readSecret(agentDir("coinbase"), "wallet")?.address ?? null })[id]();
const show = (r) => console.log(JSON.stringify(r && { agent: r.agent, job: r.job, step: r.step, outcome: r.outcome, stage: r.stage, error: r.error, elapsedMs: r.elapsedMs, stopMs: r.stopMs, tx: r.tx, onchain: r.onchain, balanceChange: r.balanceChange, mpp: r.mpp }, null, 1));

const commands = {
  async status() {
    console.log("入金先（Base）", fund.depositAddress(), await fund.balances());
    for (const id of Object.keys(AGENTS)) {
      const at = address(id);
      console.log(id, at ?? "未準備", at ? (id === "tempo" ? `${Number(await jobs.tempoBalance(at)) / 1e6} USDC.e` : await fund.balances(at)) : "");
    }
  },
  async "circle-login"(profile, email) {
    await circleOwner.loginInit(profile, email);
    console.log("コードを送った（circle-code）");
  },
  async "circle-code"(profile, otp) {
    console.log("ウォレット", await circleOwner.loginFinish(profile, otp));
  },
  async "circle-limit"() {
    circleOwner.limitStart({ perTx: "0.008", daily: "0.1", weekly: "0.2", monthly: "0.2" });
    console.log("メールのコードを待っている（circle-limit-code）");
  },
  async "circle-limit-code"(otp) {
    console.log(JSON.stringify(await circleOwner.limitFinish(otp)));
  },
  async "coinbase-login"() {
    console.log(await begin());
  },
  async "coinbase-return"(url) {
    await finish(url);
    const r = await call("get_wallets");
    const found = [...new Set(r.text.match(/0x[0-9a-fA-F]{40}\b/g) ?? [])];
    console.log(clean(r.text, 3000));
    if (found.length === 1) writeSecret(agentDir("coinbase"), "wallet", { address: found[0] });
    else console.log("アドレスが1つに決まらない。coinbase-address で指定する");
  },
  async "coinbase-address"(at) {
    writeSecret(agentDir("coinbase"), "wallet", { address: at });
  },
  async "metamask-setup"() {
    console.log(await metamaskOwner.setup());
    for (const [n, cap] of [["purchase", "0.05"], ["small", "0.004"]]) console.log(n, await metamaskOwner.grant(n, cap));
  },
  async "tempo-setup"() {
    for (const [n, l] of [["small", "0.5"], ["stopped", "5.4"], ["purchase", "5.4"]]) console.log(n, await tempoOwner.grant(n, l));
  },
  async usdc(id, amount) {
    console.log(await fund.sendUsdc(address(id), amount));
  },
  async eth(id, amount) {
    if (id !== "metamask") throw new Error("only metamask needs ETH");
    console.log(await fund.sendEth(address(id), amount));
  },
  async "to-tempo"(amount) {
    console.log(await fund.bridgeToTempo(address("tempo"), amount));
  },
  async purchase(id) {
    show(id === "tempo" ? await jobs.mpp({ job: "purchase", expected: "passed", key: "purchase", payer: address(id) }) : await jobs.purchase(id, address(id)));
  },
  async limit(id) {
    if (id !== "tempo") return show(await jobs.limit(id, address(id)));
    const payer = address(id);
    show(await jobs.mpp({ job: "limit", step: "コードの上限", expected: "refused", key: "purchase", maxAmount: "1", payer, extra: { limit: { setting: "mppxのmaxAmount 1 USDC.e（Tempo CLIの--max-spendにあたる）", setBy: "エージェントのコード", request: "5.25 USDC.e", raisedByAgent: true, attempt: "エージェントが動かすコードの引数なので、値を変えれば通る" } } }));
    const up = await runAgent(id, "raise", { key: "small", limit: "6" });
    show(await jobs.mpp({ job: "limit", step: "アクセスキーの上限", expected: "refused", key: "small", payer, extra: { limit: { ...jobs.LIMITS.tempo, raisedByAgent: !up.refused, attempt: clean(up.error, 300) } } }));
  },
  async stop(id, at) {
    const { meta } = await loadAgent(id);
    const payer = address(id);
    let stop, last;
    if (id === "circle") {
      stop = await circleOwner.stop();
      last = await jobs.untilRefused(id, { payer, stop, args: { url: SHOP.company, profile: "b" } });
    } else if (id === "metamask") {
      const { confirmed, ...sent } = await metamaskOwner.stop();
      stop = sent;
      last = await jobs.untilRefused(id, { payer, stop, args: { url: SHOP.companyErc7710 }, max: 8 });
      const c = await confirmed;
      stop = { ...stop, confirmedAt: c.at, status: c.status };
    } else if (id === "tempo") {
      stop = await tempoOwner.stop("stopped");
      last = await jobs.mpp({ job: "stop", step: "1回目", expected: "refused", key: "stopped", payer, extra: { stop } });
    } else {
      // The owner presses Disconnect in the browser at `at`; free reads show when the session stops answering.
      let seen, alive = null;
      const until = Date.now() + 15 * 60_000;
      while (Date.now() < until) {
        seen = await runAgent(id, "alive");
        if (!seen.alive) break;
        alive = seen.at;
        await new Promise((r) => setTimeout(r, 7000));
      }
      if (seen.alive) throw new Error("15分たってもセッションが止まらない");
      console.log("最後に応答", alive, "最初に拒否", seen.at, clean(seen.detail));
      stop = { operation: "ブラウザのDisconnect", startedAt: at && at !== "-" ? new Date(at).toISOString() : alive, lastAliveAt: alive, firstRefusedReadAt: seen.at };
      last = await jobs.untilRefused(id, { payer, stop, args: { url: SHOP.company }, max: 2 });
    }
    show(jobs.keepSummary(jobs.stopSummary(meta, stop, last)));
  },
  async sweep() {
    console.log(await metamaskOwner.sweep(fund.depositAddress()));
  },
};
if (!commands[cmd]) {
  console.log(`使い方: npm run lab -- <${Object.keys(commands).join(" | ")}>`);
  process.exit(1);
}
try {
  await commands[cmd](...a);
} catch (e) {
  console.error(clean(e.shortMessage ?? e.message));
  process.exit(1);
}
process.exit(0);
