// ② 処理 Lambda（仕様書 5-2）。SQS から受け取った LINE のイベントを振り分ける。担当A・B
import { createDeps } from "../../adapters/index.js";
import { handleConfirm, handleDirectText } from "../../core/direct.js";

interface LineEvent {
  type: string;
  replyToken?: string;
  source: { type: "user" | "group" | "room"; userId?: string; groupId?: string };
  message?: { type: string; text?: string };
  postback?: { data: string };
}

const deps = createDeps();

export async function processLineEvent(e: LineEvent): Promise<void> {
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
