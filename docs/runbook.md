# 実測の手順

`npm run lab -- <命令>`。鍵は手元にしか無いので、配分から残金の戻しまで同じ環境で続けて行う。

## 準備

1. `status`：入金先の残高を見る
2. `circle-login a <メール>` → `circle-code a <コード>`、`circle-login b <メール>` → `circle-code b <コード>`
3. `circle-limit` → `circle-limit-code <コード>`：1回0.008、1日0.1、1週間・1か月0.2 USDC
4. `coinbase-login` → 許可した後のURLで`coinbase-return <URL>`
5. `usdc circle 0.2`、`usdc coinbase 0.05`、`usdc metamask 0.05`、`eth metamask 0.0002`、`to-tempo 5.45`
6. `metamask-setup`、`tempo-setup`

## 測定

| 順 | circle | coinbase | metamask | tempo |
| --- | --- | --- | --- | --- |
| 1 | `purchase` | `purchase` | `purchase` | `limit` |
| 2 | `limit` | `limit` | `limit` | `stop` |
| 3 | `stop` | `stop`（本人がDisconnect） | `stop` | `purchase` |

- circleの停止は、aで`logout --scope all`し、別にログインしてあるbで買えなくなるまでを測る
- tempoは購入を最後にする。先に買うと残高が無くなり、上限・失効による拒否と区別できない。断られるはずの決済が送られたら、それを1回の購入とみなし、以後は送らない
- 503・タイムアウトでは払い直さない。購入の状態とチェーンの取引を読む

## 後始末

`sweep`でmetamaskの残りを入金先へ戻し、`npm run build`、コミット、プッシュ。
