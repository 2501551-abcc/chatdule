# デプロイの手順（担当E が作る・Lab の持ち主 A が実行する）

本番は AWS Academy Learner Lab で動かす。Lab はチームで共有できないので、デプロイは Lab の持ち主（A）だけが行う。

TODO（担当E）:

1. Lambda に上げる形にまとめる方法（esbuild で1ファイルにする）
2. Lab の AWS コンソールでの手順（Lambda・API Gateway・SQS・DynamoDB）
3. Lambda の権限は `LabRole` を選ぶ
4. 環境変数（または Secrets Manager / パラメータストア）に `LINE_CHANNEL_SECRET`・`LINE_CHANNEL_ACCESS_TOKEN`・`ANTHROPIC_API_KEY` を入れ、`USE_FAKES=false` にする
5. LINE Developers の Webhook URL に API Gateway の URL を入れる
6. Lab のセッションが切れたあとも返事が来るか確かめる
