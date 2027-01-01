/** The public page. Pure: records in, HTML out. */
import { STAGES } from "../config.mjs";
import { meta as circle } from "../agents/circle.mjs";
import { meta as coinbase } from "../agents/coinbase.mjs";
import { meta as metamask } from "../agents/metamask.mjs";
import { meta as tempo } from "../agents/tempo.mjs";

export const AGENTS = [circle, coinbase, metamask, tempo];
const REPO = "https://github.com/kato9292929/kato9292929-agent-wallet-lab";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const jst = (iso) => (iso ? new Date(iso).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", hour12: false }) : "—");
export const secs = (ms) => (ms === null || ms === undefined ? "—" : ms < 60_000 ? `${(ms / 1000).toFixed(1)}秒` : `${Math.floor(ms / 60_000)}分${Math.round((ms % 60_000) / 1000)}秒`);
const JOB = { purchase: "購入", limit: "上限", stop: "停止後の購入", "stop-time": "停止まで" };

export function outcome(r) {
  if (r.outcome === "passed") return "通った";
  if (r.outcome === "refused") return `断られた（${STAGES[r.stage] ?? "段階は不明"}${r.simulated ? "・送信前の模擬実行" : ""}）`;
  if (r.outcome === "stopped") return `${secs(r.stopMs)}で停止`;
  if (r.outcome === "not-stopped") return "測った範囲では止まらなかった";
  return "結果が分からない";
}
const tone = (r) => (["unknown", "not-stopped"].includes(r.outcome) || (r.expected && r.expected !== r.outcome) ? "bad" : "ok");
export const publicJson = (records) => ({ agents: AGENTS.map(({ id, wallet, protocol, network }) => ({ id, wallet, protocol, network })), records });

const last = (rs, id, job) => rs.filter((r) => r.agent === id && r.job === job).at(-1);
function cell(r, k) {
  if (!r) return `<td class=none data-k="${k}">未測定</td>`;
  const more = r.job === "purchase" ? secs(r.elapsedMs) : "";
  return `<td class=${tone(r)} data-k="${k}">${esc(outcome(r))}${more && more !== "—" ? `<br><span class=sub>${esc(more)}</span>` : ""}</td>`;
}
const row = (k, v) => (v === null || v === undefined || v === "" ? "" : `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`);

function record(r) {
  const rows = [
    row("時刻", esc(jst(r.at))),
    row("価格", esc(r.price)),
    row("402から本文まで", r.outcome === "passed" ? esc(secs(r.elapsedMs)) : ""),
    row("手数料", r.outcome === "passed" ? esc(r.fee) : ""),
    row("決済のtx", r.txUrl ? `<a href="${esc(r.txUrl)}">${esc(r.tx.slice(0, 10))}…${esc(r.tx.slice(-6))}</a>` : ""),
    row("チェーンで確認", r.onchain ? esc(`${r.onchain.ok === true ? "一致" : r.onchain.ok === false ? "不一致" : "確認できず"}：${r.onchain.detail}`) : ""),
    row("残高の変化", esc(r.balanceChange)),
    row(r.agent === "coinbase" ? "届いた応答（本文を含む）" : "届いた本文", r.body ? `<code>${esc(r.body.excerpt)}</code><br><span class=sub>${esc(r.body.bytes)}バイト、SHA-256 ${esc(r.body.sha256.slice(0, 16))}…</span>` : ""),
    row("エラー", r.error ? `<code>${esc([r.error.code, r.error.message].filter((x) => x !== undefined).join("："))}</code>` : ""),
    r.limit && row("上限の設定", esc(r.limit.setting)),
    r.limit && row("設定した人", esc(r.limit.setBy)),
    r.limit && row("エージェントが上限を変えられるか", `${r.limit.raisedByAgent === null ? "確かめられず" : r.limit.raisedByAgent ? "変えられる" : "変えられない"}${r.limit.attempt ? `<br><code>${esc(r.limit.attempt)}</code>` : ""}`),
    r.stop && row("止める操作", `${esc(r.stop.operation)}（${esc(jst(r.stop.startedAt))}）`),
    r.mpp?.quote && row("見積り", esc(`${r.mpp.quote.total} USDC.e`)),
    r.mpp?.purchaseId && row("購入ID", `<code>${esc(r.mpp.purchaseId)}</code>`),
    r.mpp?.idempotencyKey && row("Idempotency-Key", `<code>${esc(r.mpp.idempotencyKey)}</code>`),
    r.mpp?.timeline?.length && row("状態", r.mpp.timeline.map((t) => `${esc(t.status)} ${esc(jst(t.at))}`).join("<br>")),
  ];
  return `<details><summary><span>${esc(JOB[r.job] ?? r.job)}${r.step ? `（${esc(r.step)}）` : ""}</span><span class=${tone(r)}>${esc(outcome(r))}</span></summary><dl>${rows.filter(Boolean).join("")}</dl></details>`;
}

export function page(records) {
  const usesSdk = records.some((r) => r.agent === "coinbase" && /SDK/.test(r.wallet));
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>エージェントウォレット検証</title>
<meta name="description" content="各社のエージェント用ウォレットに同じ買い物をさせ、決済・上限・停止を実際の決済で測った記録。">
<style>
:root{--bg:#fff;--fg:#1b1d21;--sub:#5d636d;--line:#dcdfe4;--ok:#17603a;--bad:#a32116;--link:#1a4fa3}
@media(prefers-color-scheme:dark){:root{--bg:#15171a;--fg:#e9ebee;--sub:#a2a8b2;--line:#33373e;--ok:#7fd0a0;--bad:#ff9a8d;--link:#9dbdf5}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.75 system-ui,"Hiragino Sans","Noto Sans JP",sans-serif}
main{max-width:56rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.75rem;line-height:1.35;margin:0 0 .75rem}h2{font-size:1.25rem;margin:2.75rem 0 .5rem}
p{margin:.5rem 0}a{color:var(--link)}.sub{color:var(--sub);font-size:.875rem}
.scroll{overflow-x:auto;margin-top:1rem}table{border-collapse:collapse;width:100%;min-width:40rem}
th,td{text-align:left;vertical-align:top;padding:.625rem .75rem .625rem 0;border-bottom:1px solid var(--line);font-weight:400}
thead th{color:var(--sub);font-size:.875rem}tbody th{font-weight:600}
.ok{color:var(--ok)}.bad{color:var(--bad)}.none{color:var(--sub)}
details{border-bottom:1px solid var(--line)}
summary{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.25rem 1rem;padding:.75rem 0;cursor:pointer}
summary:focus-visible,a:focus-visible{outline:2px solid var(--link);outline-offset:2px}
dl{margin:0 0 1rem}dl div{display:grid;grid-template-columns:12rem 1fr;gap:.25rem 1rem;padding:.25rem 0}
dt{color:var(--sub);font-size:.875rem;line-height:2}dd{margin:0;min-width:0}code{font-size:.875rem;overflow-wrap:anywhere}
td{min-width:6.5rem}
@media(max-width:44rem){dl div{grid-template-columns:1fr;gap:0}table{min-width:0}thead{display:none}tbody tr{display:block;padding:.75rem 0;border-bottom:1px solid var(--line)}tbody th,tbody td{display:block;border:0;padding:.125rem 0}td::before{content:attr(data-k);display:inline-block;width:8.5rem;color:var(--sub);font-size:.875rem}td br{display:none}td .sub{margin-left:.75rem}}
</style>
</head>
<body>
<main>
<h1>エージェントウォレット検証</h1>
<p>各社のエージェント用ウォレットを1つずつ持つサブエージェントに同じ買い物をさせ、決済が通るか、上限を超えた決済をどの段階で断るか、止める操作から実際に止まるまでの時間を、実際の決済で測った記録です。</p>
<div class=scroll><table>
<thead><tr><th>ウォレット</th><th>購入</th><th>上限を超えた決済</th><th>停止まで</th></tr></thead>
<tbody>${AGENTS.map((a) => `<tr><th>${esc(a.wallet)}<br><span class=sub>${esc(a.protocol)}・${esc(a.network)}</span></th>${cell(last(records, a.id, "purchase"), "購入")}${cell(last(records, a.id, "limit"), "上限を超えた決済")}${cell(last(records, a.id, "stop-time"), "停止まで")}</tr>`).join("")}</tbody>
</table></div>
<h2>測り方</h2>
<p>x402の購入先は<a href="https://osd.x402jp.com/edinet">EDINET402</a>の企業データ（BaseのUSDC、0.005）です。MetaMaskには、同じデータを同じ価格で返すERC-7710用のURLを使います。MPPではOpenRouterのクレジットを5ドル分買います。</p>
<p>「402から本文まで」は、サブエージェントが402を受け取ってから本文を受け取り終わるまでの時間です。CircleとCoinbaseは、この間にウォレット側がもう一度402を取りに行く時間を含みます。x402の決済は、売り手が受け取った額をBaseの取引で確かめています。</p>
<p>停止は、止める操作を始めてから、購入の要求が初めて断られるまでの時間です。</p>
${usesSdk ? "<p>CoinbaseはCDP SDKで測りました。SDKの累計上限（<code>maxCumulativeSpend</code>）は、エージェントのプロセスの中での判定です。</p>" : ""}
${AGENTS.map((a) => {
  const rs = records.filter((r) => r.agent === a.id);
  return `<h2 id="${a.id}">${esc(a.wallet)}</h2><p class=sub>サブエージェント ${esc(a.id)}・${esc(a.protocol)}・${esc(a.network)}・<a href="${esc(a.docs)}">公式ドキュメント</a></p>${rs.length ? rs.map(record).join("") : "<p class=none>まだ測っていません。</p>"}`;
}).join("")}
<h2>データ</h2>
<p><a href="/records.json">records.json</a>に同じ記録があります。コードは<a href="${REPO}">GitHub</a>にあります。</p>
</main>
</body>
</html>
`;
}
