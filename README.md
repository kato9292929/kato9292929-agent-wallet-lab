# agent-wallet-lab

各社のエージェント用ウォレットを1つずつ持つサブエージェントに同じ買い物をさせ、決済・上限・停止を実際の決済で測って公開する。

| サブエージェント | ウォレット | プロトコル | 買うもの |
| --- | --- | --- | --- |
| circle | Circle Agent Wallets（`services pay --direct`） | x402（Base） | EDINET402の企業データ、0.005 USDC |
| coinbase | Coinbase Wallet MCP（agent wallet） | x402（Base） | 同上 |
| metamask | MetaMask Smart Accounts Kit（ERC-7710の委任） | x402（Base） | 同じデータのERC-7710用URL、0.005 USDC |
| tempo | Tempoのアクセスキー（mppx） | MPP（Tempo） | OpenRouterのクレジット、5ドル |

ウォレットを足すときは、`src/agents/`に`meta`と`ops`を持つファイルを1つ作り、`src/agents/index.mjs`に加える。

## 使い方

```bash
npm ci
npm test
npm run build
node scripts/rehearse-metamask.mjs
node scripts/rehearse-tempo.mjs
node scripts/rehearse-bridge.mjs
```

`rehearse-*`は資金を使わない。metamaskとbridgeはBaseの模擬実行、tempoはテストネット。実測の手順は[docs/runbook.md](docs/runbook.md)、着手前の調査は[docs/preflight.md](docs/preflight.md)。

## 環境変数

| 名前 | 用途 |
| --- | --- |
| `MAINNET_BUYER_BASE_KEY` | 入金の受け口と配分だけに使う。買い物には使わない |
| `OPENROUTER_MANAGEMENT_KEY` | クレジットの購入（`billing:write`）。通信の途中で鍵を付ける環境では不要 |
| `BASE_RPC_URL` | 任意。既定は`https://mainnet.base.org` |
| `AGENT_WALLET_LAB_HOME` | 任意。鍵の置き場所。既定は`~/.agent-wallet-lab` |

サブエージェントの鍵は、環境変数ではなくリポジトリの外のフォルダに1体ずつ分けて作る。サブエージェントは別プロセスで動き、親の環境変数のうち自分に要るものだけを受け取る。

## 記録

`data/records.json`に1件ずつ追記し、`npm run build`で`public/`にページとJSONを作る。書く前に、手元の鍵と環境変数の値が含まれないことを確かめる。
