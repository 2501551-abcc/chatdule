# デプロイの手順（担当A が実行する）

本番はチームの AWS アカウントで動かす。AWS の構成は `infra/template.yaml` に書いてあり、コンソールで1つずつ作らずに、このファイルからまとめて作る（AWS SAM を使う）。ほかのメンバーは PR を出し、main に入ったものを A がデプロイする。

## 作られるもの

| 名前                | 種類            | 役割                                                       |
| ------------------- | --------------- | ---------------------------------------------------------- |
| `ReceiverFunction`  | Lambda          | ① 受付。署名を確かめて SQS に入れ、すぐ 200 を返す         |
| `ProcessorFunction` | Lambda          | ② 処理。SQS から取り出して読み取り・判定・返信をする       |
| `CalendarFunction`  | Lambda          | ③ カレンダー。購読URLに .ics で予定を返す                  |
| `ApiFunction`       | Lambda          | ④ 画面用。LIFF の画面を返し、画面からの読み書きを受ける    |
| `HttpApi`           | API Gateway     | 入口（`/webhook`・`/calendar/{token}`・`/app`・`/api`）    |
| `EventQueue`        | SQS             | 処理待ちの列                                               |
| `DeadLetterQueue`   | SQS             | 3回失敗したイベントの置き場所（原因を調べる用）            |
| `EventsTable`       | DynamoDB        | 予定（確定・仮・シフト）                                   |
| `StateTable`        | DynamoDB        | 利用者・バイト先・グループと、確認待ちなどの一時的な値     |
| `DedupeTable`       | DynamoDB        | 受け取った Webhook の ID（2回処理しないため。1日で消える） |
| `Secrets`           | Secrets Manager | LINE のトークン・Claude API のキー                         |

Lambda の権限（IAM ロール）は SAM が関数ごとに作る。それぞれ使う表・列・秘密情報だけにさわれる。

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

## 最初の1回だけ：使いすぎを防ぐ

AWS の費用はアカウントの持ち主に請求される。デプロイの前に、AWS コンソールの **Billing and Cost Management** → **Budgets** で予算（例：月 5 ドル）を作り、超えそうになったらメールが届くようにしておく。

Lambda・API Gateway・SQS・DynamoDB はどれも使った分だけの料金で、チーム内で試すくらいなら無料枠に収まる見込み。Secrets Manager だけは置いておくだけで月 0.4 ドルほどかかる。

## ふだん：main に入れば自動でデプロイされる（GitHub Actions）

PR を main にマージすると、GitHub Actions の **deploy**（`.github/workflows/deploy.yml`）が、チェックを通したうえで AWS にデプロイする。手でログインしてデプロイする必要はない。

- AWS の鍵は GitHub に置かない。GitHub が毎回その場限りの許可（OIDC）をもらって、役割 `chatdule-github-deploy` で動く。この役割は、このリポジトリの main からしか使えない。
- `chatdule-github-deploy` にできるのは、CloudFormation に頼むことと、SAM の置き場所（S3）に上げることだけ。Lambda・DynamoDB などは、CloudFormation が役割 `chatdule-cfn-exec` で作る。
- 動いた結果は GitHub の **Actions** → **deploy** で見る。落ちたら、そのログを見て直す。
- 手で動かしたいときは **Actions** → **deploy** → **Run workflow**。

### 最初の1回だけ：GitHub から使える役割をつくる

1. 下の「手でデプロイするとき：AWS にログインする」のとおりログインする
2. このアカウントに GitHub の OIDC プロバイダーがもうあるか確かめる（何か出たら、もうある）

```bash
aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[?contains(Arn, 'token.actions.githubusercontent.com')]"
```

3. 役割をつくる（もうあったときは `CreateOidcProvider=false` にする）

```bash
aws cloudformation deploy --template-file infra/github-deploy.yaml --stack-name chatdule-github-deploy --region ap-southeast-2 --capabilities CAPABILITY_NAMED_IAM --parameter-overrides CreateOidcProvider=true
```

4. GitHub のリポジトリの **Settings** → **Secrets and variables** → **Actions** → **Variables** に、`AWS_ACCOUNT_ID`（12桁のアカウント番号）を足す。これがないと deploy は何もしない

## 手でデプロイするとき：AWS にログインする

```bash
aws login
```

ブラウザが開くので、ログインする。確かめる（アカウント番号が出ればよい）。

```bash
aws sts get-caller-identity
```

鍵（アクセスキー）はパソコンの外に出さない。GitHub・チャット・AI のツールに貼らないこと。

## 手でデプロイする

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
| AWS Region                           | `ap-southeast-2`（シドニー）                          |
| Parameter UseFakes                   | `false`（Lambda が動くかだけ試すときは `true`）       |
| Parameter LiffId                     | LIFF の ID（まだなければ空のまま。あとで入れ直す）    |
| Parameter LiffChannelId              | LIFF を作った LINE ログインチャネルのチャネル ID      |
| Confirm changes before deploy        | `y`                                                   |
| Allow SAM CLI IAM role creation      | `y`（Lambda ごとの権限を作るため）                    |
| Save arguments to configuration file | `y`（`samconfig.toml` に保存。GitHub には上がらない） |

リージョンはシドニーにする。チームのアカウント（AWS の新しいプロジェクト型）はシドニーに決められていて、東京を使うには「アドバンスト機能」を有効にする必要があるため。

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

## 最初の1回だけ：LIFF の画面をつくる

予定一覧・予定の編集・初期設定・文面の選択の画面（仕様書 4-3）。LIFF がなくても bot は動くが、ボタンが一部出ない（［文面を見る］はトークに文面を出す）。

1. LINE Developers → 同じプロバイダーで **LINEログイン** のチャネルを作る（Messaging API のチャネルとは別）
2. そのチャネルの **LIFF** タブ → **追加**
   - サイズ：**Full**
   - エンドポイント URL：Outputs の `LiffEndpointUrl`（`https://…/app`）
   - Scope：`openid`・`profile` にチェック
   - **shareTargetPicker** をオンにする（文面をシェアで送るため）
3. できた **LIFF ID** と、チャネル基本設定の **チャネル ID** を控える
4. もう一度デプロイして、`LiffId` と `LiffChannelId` に入れる

```bash
sam deploy --template-file infra/template.yaml --parameter-overrides LiffId=控えたLIFF_ID LiffChannelId=控えたチャネルID
```

5. LINE ログインのチャネルを **公開** にする（開発中のままだと、チャネルの管理者しか画面を開けない）

## 動いているか確かめる

1. Bot と1対1のトークで「土曜11時に天神」と送り、「合ってる？」が返ってくるか確かめる
2. 返ってこないときは、CloudWatch → **ロググループ** → `/aws/lambda/chatdule-ReceiverFunction-…`、`/aws/lambda/chatdule-ProcessorFunction-…` を見る

## 困ったとき

| こと                        | 見るところ・やること                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `検証` で失敗する           | Receiver のログ。`LINE_CHANNEL_SECRET がありません` や `Secrets Manager の値が足りません` なら、上の「秘密情報を入れる」をやる |
| 返事が来ない                | Processor のログ。3回失敗したイベントは `DeadLetterQueue` に入る（SQS のコンソールで中身を見られる）                           |
| `sam deploy` で権限のエラー | ログインが切れている。`aws login` をやり直す                                                                                   |
| 全部消したい                | `sam delete --stack-name chatdule`。予定の表（`EventsTable`）は消えずに残る（うっかり消さないため）                            |

## ログに出さないもの（仕様書 6章）

発言の本文・画像の内容・トークンはログに出さない。`console.log` で LINE のイベントをそのまま出さないこと。
