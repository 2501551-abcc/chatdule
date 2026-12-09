// ② 処理 Lambda（仕様書 5-2）。SQS から受け取った LINE のイベントを振り分ける。担当A・B
import { createDeps } from "../../adapters/index.js";
import { loadEnvWithSecrets } from "../../adapters/secrets.js";
import { handleConfirm, handleDirectText } from "../../core/direct.js";
import type { Deps } from "../../core/ports.js";
import { lineEvent, type LineEvent } from "../../shared/index.js";

export async function processLineEvent(e: LineEvent, deps: Deps): Promise<void> {
  const userId = e.source.userId;
  if (!userId || !e.replyToken) return;
  if (e.source.type === "user" && e.type === "message" && e.message?.type === "text" && e.message.text) {
    return handleDirectText({ userId, text: e.message.text, replyToken: e.replyToken }, deps);
  }
  if (e.type === "postback" && e.postback) {
    return handleConfirm({ userId, data: e.postback.data, replyToken: e.replyToken }, deps);
  }
  // TODO（担当B）: グループの発言（F-03）、画像（F-04）、送信取消（F-21）など
}

/** SQS から届く形（使う分だけ） */
export interface SqsEvent {
  Records: { messageId: string; body: string }[];
}

/** 失敗したものだけを SQS に返す（成功したものは消える） */
export interface SqsBatchResult {
  batchItemFailures: { itemIdentifier: string }[];
}

export async function processRecords(event: SqsEvent, deps: Deps): Promise<SqsBatchResult> {
  const failures: SqsBatchResult["batchItemFailures"] = [];
  for (const record of event.Records) {
    try {
      await processLineEvent(lineEvent.parse(JSON.parse(record.body)), deps);
    } catch (e) {
      console.error("処理で失敗しました", record.messageId, e instanceof Error ? e.message : "unknown");
      failures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures: failures };
}

let depsPromise: Promise<Deps> | undefined;

export async function handler(event: SqsEvent): Promise<SqsBatchResult> {
  depsPromise ??= loadEnvWithSecrets().then((env) => createDeps(env));
  let deps: Deps;
  try {
    deps = await depsPromise;
  } catch (e) {
    depsPromise = undefined;
    throw e;
  }
  return processRecords(event, deps);
}
