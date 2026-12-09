// 本物の LINE（Messaging API）。応答メッセージとプッシュメッセージを送る。担当A
// ボタン（quickReply）は postback にして、押されたら data が ② 処理 Lambda に届く。
// ログにトークンや本文を出さないこと（仕様書 6章）。
import type { Messenger, OutgoingMessage } from "../core/ports.js";

const API = "https://api.line.me/v2/bot/message";

export function toLineMessage(m: OutgoingMessage): Record<string, unknown> {
  const message: Record<string, unknown> = { type: "text", text: m.text };
  if (m.quickReply && m.quickReply.length > 0) {
    message.quickReply = {
      items: m.quickReply.map((q) => ({
        type: "action",
        action: { type: "postback", label: q.label, data: q.data, displayText: q.label },
      })),
    };
  }
  return message;
}

export function createLineMessenger(accessToken: string, fetchFn: typeof fetch = fetch): Messenger {
  const post = async (path: string, payload: Record<string, unknown>) => {
    const res = await fetchFn(`${API}/${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`LINE API エラー: ${path} ${res.status}`);
  };
  return {
    async reply(replyToken, messages) {
      await post("reply", { replyToken, messages: messages.map(toLineMessage) });
    },
    async push(userId, messages) {
      await post("push", { to: userId, messages: messages.map(toLineMessage) });
    },
  };
}
