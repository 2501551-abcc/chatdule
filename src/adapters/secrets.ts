// 秘密情報（LINE のトークン・Claude API のキー）を Secrets Manager から読む。担当A
// SECRET_ID がなければ何もしない（手元では .env の値をそのまま使う）。
// 読んだ値は Lambda が動いている間だけメモリに置く。ログに出さないこと。
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { z } from "zod";

// Secrets Manager に置く JSON の形（データではなく設定なので、ここで決める）
const secretValues = z.object({
  LINE_CHANNEL_SECRET: z.string().min(1),
  LINE_CHANNEL_ACCESS_TOKEN: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
});

let cache: Promise<NodeJS.ProcessEnv> | undefined;

/** 環境変数に秘密情報を足したものを返す（2回目からは最初の結果を使う） */
export function loadEnvWithSecrets(
  env: NodeJS.ProcessEnv = process.env,
  client: Pick<SecretsManagerClient, "send"> = new SecretsManagerClient({}),
): Promise<NodeJS.ProcessEnv> {
  cache ??= (async () => {
    const secretId = env.SECRET_ID;
    if (!secretId) return env;
    const res = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
    const parsed = secretValues.safeParse(JSON.parse(res.SecretString ?? "{}"));
    if (!parsed.success) {
      // どのキーが足りないかだけ出す（値は出さない）
      const keys = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Secrets Manager の値が足りません: ${keys}`);
    }
    return { ...env, ...parsed.data };
  })();
  cache.catch(() => {
    cache = undefined; // 失敗したら次の呼び出しで読み直す
  });
  return cache;
}

/** テスト用：読んだ値を忘れる */
export function clearSecretsCache(): void {
  cache = undefined;
}
