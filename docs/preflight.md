# 着手前の調査（2026-12-25、2027-01-01に再確認）

公式ドキュメント・ライブラリの最新版・本番の応答・資金を使わない予行で確かめた結果。

## 決めた構成

- x402の購入先はEDINET402（`https://osd.x402jp.com/api/edinet/company/7203`、BaseのUSDC、0.005）
- metamaskの購入先は`https://osd.x402jp.com/api/edinet/erc7710/company/7203`。同じデータを同じ価格で返し、MetaMaskのfacilitatorだけにつなぐ。既存URLの402は変わっていない
- circleは`services pay --direct`。スマートアカウントの署名が受け付けられるかは最初の1回で確かめる
- coinbaseはWallet MCPのagent wallet。クライアント登録と許可画面までこの環境から届く。使えないときだけCDP SDKにする
- Tempoの資金は、BaseのUSDCからLI.FI（鍵は不要、経路はAcross）でUSDC.eにする。5.45 USDCの見積りは最低5.4347 USDC.e（2027-01-01）。OpenRouterはUSDC.eも受け付けるため、OUSDへの両替はしない。Relayは2027-01-01時点でTempoを止めている（`CHAIN_DISABLED`）
- 鍵はサブエージェントごとに新しく作る

## 資金を使わない予行

| 対象 | 方法 | 結果 |
| --- | --- | --- |
| metamask | Baseの`eth_call`で委任の引き換えを模擬 | 上限0.05なら通り、0.004では`ERC20TransferAmountEnforcer:allowance-exceeded`。エージェントが0.005の再委任に署名しても親の上限が効く |
| tempo | テストネットで5.25 OUSDを請求する売り手を立てて購入 | 上限0.5の鍵は`SpendingLimitExceeded`、失効した鍵は`KeyAlreadyRevoked`、購入用の鍵は通る。アクセスキー自身による上限変更は`UnauthorizedCaller` |

## 最初の構成で動かなかった点

| 対象 | 事実 | 根拠 |
| --- | --- | --- |
| JIN | 402に出るのはSolanaのUSDC（`series`のみArbitrum経由の選択肢もあり）。Baseが無く、Baseのウォレットでは買えない | 本番の`PAYMENT-REQUIRED` |
| JIN | Base対応のコードは入っている。`X402_BASE_RECIPIENT`があり、facilitator（PayAI）がBaseを受け付けるときだけ402に並ぶ。PayAIは受け付けている | JINの`src/lib/x402-route.ts`、`https://facilitator.payai.network/supported` |
| JIN×metamask | PayAIの`/supported`にERC-7710の記載は無い。自社のx402-facilitatorはSolanaとNEAR Intentsのみ | 同上、x402-facilitatorの`README.md` |
| coinbase | Agentic Wallet（`awal`・Payments MCP）は廃止の途中。資金の引き出し期限は2027-01-15。後継はWallet MCP | https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/wallet-mcp |
| tempo | Tempo CLIの`keys revoke`は、失効の操作をブラウザで行うページを案内するだけ。コードから失効するには`revokeKey`を使う | https://tempo.com/docs/cli/wallet |
| 価格 | JINの有料は`series` $0.01、`movers` $0.02、`brief/{item}` $0.01、`brief` $0.05 | https://jin.x402jp.com/openapi.json |

## ERC-7710を受け付けるfacilitator

MetaMaskが運営するfacilitatorがBase本番（`eip155:8453`）で`eip3009`・`permit2`・`erc7710`を受け付ける（`/supported`で確認）。

- URL：`https://tx-sentinel-base-mainnet.dev-api.cx.metamask.io/platform/v2/x402`（公式の手順に載る本番用URLが`dev-api`。`api.cx`側の応答にBase本番は無い）
- 手順：https://docs.metamask.io/smart-accounts-kit/development/guides/x402/seller/
- `@x402/core`は、同じscheme・networkについて先に登録したfacilitatorだけを使う。PayAIと並べて足すだけでは使われないため、ERC-7710用のサーバを分けて持つ
- Circle CLIはERC-7710の選択肢を扱わないため、402ではEIP-3009のBaseを先に並べる

## 上限と停止

| ウォレット | 上限 | 判定する場所（文書上） | 停止 |
| --- | --- | --- | --- |
| circle | `circle wallet limit set`（1回・1日・1週間・1か月。変更にメールのコード） | CircleのAPI | 専用の停止は文書に無い。`circle wallet logout --scope all`。サーバ側の失効の有無は、CLI 1.5.1のヘルプでは失効する。実測する |
| coinbase（Wallet MCP） | agent walletの24時間の上限（ブラウザで設定） | CoinbaseのAPI | ブラウザのDisconnect |
| coinbase（CDP SDK、予備） | `maxCumulativeSpend` | エージェントのプロセスの中 | 全署名を拒否するポリシーへ差し替え |
| metamask | 委任のcaveat（`erc20TransferAmount`・`erc20PeriodTransfer`） | オンチェーン（facilitatorの事前の模擬実行で先に断られうる） | `disableDelegation`（BaseのETHが必要） |
| tempo | `--max-spend`とアクセスキーの上限 | 前者はCLI、後者はオンチェーン | `revokeKey` |

`--max-spend`・`SpendControls`はエージェント側で書き換えられる。CDPのポリシーも、変更の権限があるAPIキーをエージェントが持つと書き換えられる。

## OpenRouter（MPP）

- 手順：https://openrouter.ai/docs/guides/features/agent-credit-purchases 、https://openrouter.ai/api/v1/credits/purchases/setup
- 最低5ドル。Tempoの手数料は既定で5%。OUSDで払う場合はガス代として0.01ほど余分に要る
- 管理キーは`billing:write`のアカウント単位のもの。`X-Api-Key`で送る（`Authorization`は決済の証明が使う）
- 公式はpullモードのクライアントを指定。`supportedModes`は公開文書に無く、管理キーで取る実際の見積りで確かめる。pullではサーバが送信するため`transferWithMemo`を自分で送る必要は無い
- 同じ`Idempotency-Key`は24時間同じ購入を指すが、二重送金は防がない。503・タイムアウトでは払い直さず、購入IDの状態を約10秒ごとに確かめる
- 残高の表示は`credited`から約15秒遅れうる

## 未確認

- 日本の利用可否を明記した条項は、確認できたOpenRouter・Circle・MetaMaskの規約には見つからなかった。CoinbaseとTempoの規約は取得できていない
- CircleのウォレットがBaseに配備済みか。未配備だとUSDCが署名を検証できない可能性がある。ログイン後に確かめる
- Wallet MCPの上限に保存できる最小額
