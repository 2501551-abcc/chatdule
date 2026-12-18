// 本物の LINE（Messaging API）。応答・プッシュメッセージを送り、画像やグループの情報を取りに行く。担当A
// ボタン（quickReply）は、data があれば postback（押されたら ② 処理 Lambda に届く）、uri があれば画面を開く、
// text があればその言葉を利用者の発言として送る。flex があればカード（Flex Message）で送る。
// ログにトークンや本文を出さないこと（仕様書 6章）。
import type { ContentFile, MessageAction, Messenger, OutgoingMessage } from "../core/ports.js";

const API = "https://api.line.me/v2/bot";
const DATA_API = "https://api-data.line.me/v2/bot";

/** ボタンを LINE のアクションの形にする */
export function toLineAction(q: MessageAction): Record<string, unknown> {
  if ("uri" in q) return { type: "uri", label: q.label, uri: q.uri };
  if ("text" in q) return { type: "message", label: q.label, text: q.text };
  return { type: "postback", label: q.label, data: q.data, displayText: q.displayText ?? q.label };
}

export function toLineMessage(m: OutgoingMessage): Record<string, unknown> {
  const message: Record<string, unknown> = m.flex
    ? { type: "flex", altText: m.text.slice(0, 400), contents: m.flex }
    : { type: "text", text: m.text };
  if (m.quickReply && m.quickReply.length > 0 && !(m.flex && m.buttonsInCard)) {
    message.quickReply = {
      items: m.quickReply.slice(0, 13).map((q) => ({ type: "action", action: toLineAction(q) })),
    };
  }
  return message;
}

export function createLineMessenger(accessToken: string, fetchFn: typeof fetch = fetch): Messenger {
  const auth = { authorization: `Bearer ${accessToken}` };
  const send = (path: string, payload: Record<string, unknown>, retryKey?: string) =>
    fetchFn(`${API}/message/${path}`, {
      method: "POST",
      headers: {
        ...auth,
        "content-type": "application/json",
        ...(retryKey ? { "X-Line-Retry-Key": retryKey } : {}),
      },
      body: JSON.stringify(payload),
    });
  // カード（Flex）の形が LINE に断られたら、文章だけで送り直す（お知らせが届かないのを防ぐ）
  const post = async (
    path: string,
    base: Record<string, unknown>,
    messages: OutgoingMessage[],
    retryKey?: string,
  ) => {
    let res = await send(path, { ...base, messages: messages.map(toLineMessage) }, retryKey);
    // 409：同じ再送キーで、もう送ってある（処理のやり直し）。二重に送らずに成功とする（#30-1）
    if (res.status === 409 && retryKey) return;
    if (res.status === 400 && messages.some((m) => m.flex)) {
      const detail = await res.text().catch(() => "");
      console.error("Flex Message が受け付けられませんでした。文章で送り直します", detail.slice(0, 500));
      res = await send(
        path,
        { ...base, messages: messages.map((m) => toLineMessage({ ...m, flex: undefined })) },
        retryKey,
      );
      if (res.status === 409 && retryKey) return;
    }
    if (!res.ok) throw new Error(`LINE API エラー: ${path} ${res.status}`);
  };
  return {
    async reply(replyToken, messages) {
      await post("reply", { replyToken }, messages);
    },
    async push(userId, messages, opts) {
      await post("push", { to: userId }, messages, opts?.retryKey);
    },
    async getContent(messageId): Promise<ContentFile> {
      const res = await fetchFn(`${DATA_API}/message/${encodeURIComponent(messageId)}/content`, {
        headers: auth,
      });
      if (!res.ok) throw new Error(`LINE API エラー: content ${res.status}`);
      const mediaType = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0] ?? "";
      return { data: new Uint8Array(await res.arrayBuffer()), mediaType: mediaType.trim() };
    },
    async isGroupMember(groupId, userId) {
      const res = await fetchFn(
        `${API}/group/${encodeURIComponent(groupId)}/member/${encodeURIComponent(userId)}`,
        { headers: auth },
      );
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`LINE API エラー: member ${res.status}`);
      return true;
    },
    async getGroupName(groupId) {
      const res = await fetchFn(`${API}/group/${encodeURIComponent(groupId)}/summary`, { headers: auth });
      if (!res.ok) throw new Error(`LINE API エラー: summary ${res.status}`);
      const body: unknown = await res.json();
      return typeof body === "object" &&
        body !== null &&
        "groupName" in body &&
        typeof body.groupName === "string"
        ? body.groupName
        : "グループ";
    },
    async getGroupMemberCount(groupId) {
      const res = await fetchFn(`${API}/group/${encodeURIComponent(groupId)}/members/count`, {
        headers: auth,
      });
      if (!res.ok) return null;
      const body: unknown = await res.json();
      return typeof body === "object" && body !== null && "count" in body && typeof body.count === "number"
        ? body.count
        : null;
    },
  };
}
