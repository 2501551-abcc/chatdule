// ① 受付 Lambda（仕様書 5-2）。署名を確かめて、すぐに 200 を返す。重い処理は SQS に回す。担当A
// 同じ webhookEventId は一度だけ SQS に入れる（F-18：LINE は同じイベントを送り直すことがある）。
// ログに発言の本文やトークンを出さないこと（仕様書 6章）。
import { createDocClient, createDynamoDedupeStore, type DedupeStore } from "../../adapters/dynamodb.js";
import { verifyLineSignature } from "../../adapters/line-signature.js";
import { loadEnvWithSecrets } from "../../adapters/secrets.js";
import { createSqsQueue, type EventQueue } from "../../adapters/sqs-queue.js";
import { lineWebhookBody } from "../../shared/index.js";

/** 受け取った Webhook の ID を覚えておく時間（同じイベントの送り直しを防ぐ） */
const DEDUPE_TTL_SECONDS = 24 * 60 * 60;

export interface ApiEvent {
  body?: string | null;
  isBase64Encoded?: boolean;
  headers: Record<string, string | undefined>;
}

export interface ApiResult {
  statusCode: number;
  body: string;
}

export interface ReceiverDeps {
  channelSecret: string;
  queue: EventQueue;
  dedupe: DedupeStore;
}

export async function receive(event: ApiEvent, deps: ReceiverDeps): Promise<ApiResult> {
  const raw = event.body ?? "";
  const body = event.isBase64Encoded ? Buffer.from(raw, "base64").toString("utf8") : raw;
  if (!verifyLineSignature(body, event.headers["x-line-signature"], deps.channelSecret)) {
    return { statusCode: 401, body: "invalid signature" };
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { statusCode: 400, body: "invalid json" };
  }
  const parsed = lineWebhookBody.safeParse(json);
  if (!parsed.success) return { statusCode: 400, body: "invalid body" };

  // LINE Developers の「検証」ボタンは events が空で届く。そのまま 200 を返す
  for (const e of parsed.data.events) {
    if (!(await deps.dedupe.markIfNew(e.webhookEventId))) continue;
    try {
      await deps.queue.send(JSON.stringify(e));
    } catch (err) {
      // 入れられなかったものは忘れる。500 を返すので、LINE の送り直しで入れ直せる（F-18）
      await deps.dedupe.forget(e.webhookEventId).catch(() => undefined);
      throw err;
    }
  }
  return { statusCode: 200, body: "ok" };
}

let depsPromise: Promise<ReceiverDeps> | undefined;

async function createReceiverDeps(): Promise<ReceiverDeps> {
  const env = await loadEnvWithSecrets();
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new Error(`${name} がありません`);
    return v;
  };
  return {
    channelSecret: need("LINE_CHANNEL_SECRET"),
    queue: createSqsQueue(need("QUEUE_URL")),
    dedupe: createDynamoDedupeStore(createDocClient(), need("DEDUPE_TABLE"), DEDUPE_TTL_SECONDS),
  };
}

export async function handler(event: ApiEvent): Promise<ApiResult> {
  depsPromise ??= createReceiverDeps();
  try {
    return await receive(event, await depsPromise);
  } catch (e) {
    depsPromise = undefined;
    // 500 を返すと、LINE の「Webhookの再送」を有効にしていれば送り直してくれる
    console.error("受付で失敗しました", e instanceof Error ? e.message : "unknown");
    return { statusCode: 500, body: "error" };
  }
}
