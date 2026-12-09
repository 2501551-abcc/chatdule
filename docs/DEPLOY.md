# デプロイの手順（Lab の持ち主 A が実行する）

本番は AWS Academy Learner Lab で動かす（仕様書 5-2）。Lab はチームで共有できず、ログイン情報を人に渡すことも禁止されているので、デプロイは Lab の持ち主（A）だけが行う。ほかのメンバーは PR を出し、main に入ったものを A がデプロイする。

AWS の構成は `infra/template.yaml` に書いてある。コンソールで1つずつ作らずに、このファイルからまとめて作る（AWS SAM を使う）。

## 作られるもの

| 名前                | 種類            | 役割                                                       |
| ------------------- | --------------- | ---------------------------------------------------------- |
| `ReceiverFunction`  | Lambda          | ① 受付。署名を確かめて SQS に入れ、すぐ 200 を返す         |
| `ProcessorFunction` | Lambda          | ② 処理。SQS から取り出して読み取り・判定・返信をする       |
| `HttpApi`           | API Gateway     | LINE の Webhook の入口（`POST /webhook`）                  |
| `EventQueue`        | SQS             | 処理待ちの列                                               |
| `DeadLetterQueue`   | SQS             | 3回失敗したイベントの置き場所（原因を調べる用）            |
| `EventsTable`       | DynamoDB        | 予定（確定・仮・シフト）                                   |
| `PendingTable`      | DynamoDB        | 確認待ちの予定（［はい］を待つ間。1日で自動で消える）      |
| `DedupeTable`       | DynamoDB        | 受け取った Webhook の ID（2回処理しないため。1日で消える） |
| `Secrets`           | Secrets Manager | LINE のトークン・Claude API のキー                         |

Lambda の権限は、Lab に最初からある `LabRole` を使う（Lab では役割を作れない）。

## 最初の1回だけ：道具を入れる

A のパソコンに次を入れる。

- Node.js 22（`.nvmrc` のとおり）
- AWS CLI v2
- AWS SAM CLI

入ったか確かめる。

```bash
aws --version
```

```bash
sam --version
```

## 毎回：Lab の鍵をパソコンに入れる

Lab の鍵はセッション（約4時間）ごとに変わる。デプロイのたびに入れ直す。

1. Learner Lab の画面で **Start Lab** を押し、左上の丸が緑になるまで待つ
2. **AWS Details** → **AWS CLI** の **Show** を押す
3. 表示された `[default]` から始まる3行を、パソコンの `~/.aws/credentials` に上書きで貼る（このファイルは GitHub に上げない・人に見せない）
4. 確かめる（`LabRole` や `voclabs` が出ればよい）

```bash
aws sts get-caller-identity
```

## デプロイする

1. main の最新を取ってきて、チェックが通ることを確かめる

```bash
git switch main
```

```bash
git pull
```

```bash
npm ci
```

```bash
npm run check
```

2. Lambda に上げる形にまとめる（`dist/` にできる）

```bash
npm run build:lambda
```

3. AWS に上げる。最初の1回は `--guided` を付けて、質問に次のように答える

```bash
sam deploy --guided --template-file infra/template.yaml
```

| 質問                                 | 答え                                                  |
| ------------------------------------ | ----------------------------------------------------- |
| Stack Name                           | `chatdule`                                            |
| AWS Region                           | `us-east-1`                                           |
| Parameter UseFakes                   | `false`（Lambda が動くかだけ試すときは `true`）       |
| Confirm changes before deploy        | `y`                                                   |
| Allow SAM CLI IAM role creation      | `n`（LabRole を使うので作らない）                     |
| Save arguments to configuration file | `y`（`samconfig.toml` に保存。GitHub には上がらない） |

2回目からは次だけでよい。

```bash
npm run build:lambda
```

```bash
sam deploy --template-file infra/template.yaml
```

4. 最後に出る **Outputs** の `WebhookUrl` と `SecretName` を控える

## 最初の1回だけ：秘密情報を入れる

コードや GitHub には書かない。AWS のコンソールで直接入れる。

1. AWS コンソール → **Secrets Manager** → `SecretName` の名前のシークレットを開く
2. **Retrieve secret value** → **Edit** → **Plaintext** で次の形にして、値を入れて保存する

```json
{
  "LINE_CHANNEL_SECRET": "LINE Developers の チャネルシークレット",
  "LINE_CHANNEL_ACCESS_TOKEN": "LINE Developers の チャネルアクセストークン（長期）",
  "ANTHROPIC_API_KEY": "Claude Console の API キー"
}
```

値を変えたあと、動いている Lambda は古い値を覚えていることがある。すぐに反映したいときは、もう一度 `sam deploy` するか、Lambda のコンソールで環境変数を保存し直す（Lambda が作り直される）。

## 最初の1回だけ：LINE とつなぐ

1. LINE Developers → Messaging API のチャネル → **Messaging API設定**
2. **Webhook URL** に `WebhookUrl` を入れて **検証** を押す（「成功」と出ればよい）
3. **Webhookの利用** をオンにする
4. **Webhookの再送** をオンにする（受付で失敗したときに LINE が送り直してくれる。同じイベントは `DedupeTable` で1回だけ処理する）
5. LINE Official Account Manager の **応答設定** で、「応答メッセージ」をオフにする（Bot の返事と二重にならないように）

## 動いているか確かめる（WBS No.6）

1. Bot と1対1のトークで「土曜11時に天神」と送り、「合ってる？」が返ってくるか確かめる
2. 返ってこないときは、CloudWatch → **ロググループ** → `/aws/lambda/chatdule-ReceiverFunction-…`、`/aws/lambda/chatdule-ProcessorFunction-…` を見る
3. **End Lab** を押してセッションを終わらせ、しばらくしてからもう一度送る。返事が来れば、Lab のセッションが切れても動き続けることが確かめられた

## 困ったとき

| こと                                  | 見るところ・やること                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `検証` で失敗する                     | Receiver のログ。`LINE_CHANNEL_SECRET がありません` や `Secrets Manager の値が足りません` なら、上の「秘密情報を入れる」をやる |
| 返事が来ない                          | Processor のログ。3回失敗したイベントは `DeadLetterQueue` に入る（SQS のコンソールで中身を見られる）                           |
| `sam deploy` で権限のエラー           | Lab の鍵が古い。「Lab の鍵をパソコンに入れる」をやり直す                                                                       |
| Lab で Secrets Manager が使えなかった | 仕様書 5-2 のとおりパラメータストアに切り替える。`src/adapters/secrets.ts` を直すので、担当A に相談する                        |
| 全部消したい                          | `sam delete --stack-name chatdule`。予定の表（`EventsTable`）は消えずに残る（うっかり消さないため）                            |

## ログに出さないもの（仕様書 6章）

発言の本文・画像の内容・トークンはログに出さない。`console.log` で LINE のイベントをそのまま出さないこと。
