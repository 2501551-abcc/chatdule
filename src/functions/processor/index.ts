// ② 処理 Lambda（仕様書 5-2）。SQS から受け取った LINE のイベントを振り分ける。担当A・B
import { createDeps } from "../../adapters/index.js";
import { loadEnvWithSecrets } from "../../adapters/secrets.js";
import { handleDirectMessage, handleFollow, handleUnfollow } from "../../core/direct.js";
import {
  handleGroupEdit,
  handleGroupPostback,
  handleGroupText,
  handleJoin,
  handleLeave,
  handleMemberLeft,
  handleUnsend,
} from "../../core/group.js";
import { handlePostback } from "../../core/postback.js";
import { createHash } from "node:crypto";
import type { Deps, Messenger } from "../../core/ports.js";
import { lineEvent, type LineEvent } from "../../shared/index.js";

/** LINE のイベントを種類ごとに振り分ける（仕様書 4-1） */
export async function processLineEvent(e: LineEvent, deps: Deps): Promise<void> {
  const { source } = e;
  const userId = source.userId;
  const groupId = source.type === "group" ? source.groupId : undefined;

  switch (e.type) {
    case "follow":
      if (userId) await handleFollow(deps, userId, e.replyToken);
      return;
    case "unfollow":
      if (userId) await handleUnfollow(deps, userId);
      return;
    case "join":
      if (groupId) await handleJoin(deps, groupId, e.replyToken);
      return;
    case "leave":
      if (groupId) await handleLeave(deps, groupId);
      return;
    case "memberLeft":
      if (groupId && e.left) {
        const ids = e.left.members.flatMap((m) => (m.userId ? [m.userId] : []));
        await handleMemberLeft(deps, groupId, ids);
      }
      return;
    case "unsend":
      if (e.unsend) await handleUnsend(deps, e.unsend.messageId);
      return;
    case "messageEdited": {
      // F-21：グループの発言の編集だけを扱う
      const m = e.message;
      if (groupId && m?.type === "text" && m.text) {
        await handleGroupEdit({ groupId, userId, messageId: m.id, text: m.text }, deps);
      }
      return;
    }
    case "postback":
      // グループの参加確認（M-29）の［参加］［不参加］
      if (userId && e.postback && groupId) {
        await handleGroupPostback(deps, { groupId, userId, data: e.postback.data });
        return;
      }
      // ほかのボタンは1対1のトークにだけ出す
      if (userId && e.postback && source.type === "user") {
        await handlePostback({ userId, data: e.postback.data, replyToken: e.replyToken }, deps);
      }
      return;
    case "message": {
      const m = e.message;
      if (!m) return;
      if (groupId) {
        // グループの画像・PDF は読み取らずに破棄する
        if (m.type === "text" && m.text) {
          const { text, mentionsBot } = stripBotMention(m.text, m.mention?.mentionees ?? []);
          await handleGroupText(
            {
              groupId,
              userId,
              messageId: m.id,
              text,
              quotedMessageId: m.quotedMessageId,
              mentionsBot,
              replyToken: e.replyToken,
            },
            deps,
          );
        }
        return;
      }
      if (source.type !== "user" || !userId) return;
      const type = m.type === "text" || m.type === "image" || m.type === "file" ? m.type : "other";
      await handleDirectMessage(
        { userId, replyToken: e.replyToken, messageId: m.id, type, text: m.text },
        deps,
      );
      return;
    }
    default:
      return;
  }
}

/** Bot へのメンション（@chatdule）を発言から取る。ほかの人へのメンションはそのまま */
export function stripBotMention(
  text: string,
  mentionees: { index: number; length: number; isSelf?: boolean }[],
): { text: string; mentionsBot: boolean } {
  const self = mentionees.filter((x) => x.isSelf).sort((a, b) => b.index - a.index);
  let out = text;
  for (const x of self) out = out.slice(0, x.index) + out.slice(x.index + x.length);
  return { text: out.trim(), mentionsBot: self.length > 0 };
}

/** SQS から届く形（使う分だけ） */
export interface SqsEvent {
  Records: { messageId: string; body: string }[];
}

/** 失敗したものだけを SQS に返す（成功したものは消える） */
export interface SqsBatchResult {
  batchItemFailures: { itemIdentifier: string }[];
}

/**
 * 返信・お知らせが送れなくても、処理は失敗にしない。
 * 失敗にすると SQS がイベントを最初から送り直し、予定を二重に登録してしまう（F-18）。
 * 送れなかったことはログに残す（本文は出さない）。
 */
export function tolerantMessenger(messenger: Messenger): Messenger {
  const warn = (what: string, e: unknown) =>
    console.error(`${what}を送れませんでした`, e instanceof Error ? e.message : "unknown");
  return {
    ...messenger,
    async reply(token, messages) {
      await messenger.reply(token, messages).catch((e: unknown) => warn("返信", e));
    },
    async push(to, messages, opts) {
      await messenger.push(to, messages, opts).catch((e: unknown) => warn("お知らせ", e));
    },
  };
}

/** 文字から決まった UUID を作る（同じ文字なら同じ UUID。X-Line-Retry-Key に使う） */
export function uuidFrom(text: string): string {
  const h = createHash("sha256").update(text).digest("hex");
  // UUID の形（バージョン 4・variant 10 の印を入れる）
  const variant = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * プッシュに再送キーを付ける（#30-1）。キーは「LINE のイベントの ID」と「そのイベントで何通目か」から作るので、
 * SQS が同じイベントをやり直しても、もう届いたお知らせは LINE が送らない（月の通数も増えない）。
 */
export function withRetryKeys(messenger: Messenger, webhookEventId: string | undefined): Messenger {
  if (!webhookEventId) return messenger;
  let n = 0;
  return {
    ...messenger,
    async push(to, messages, opts) {
      n += 1;
      await messenger.push(to, messages, { retryKey: uuidFrom(`${webhookEventId}:${n}`), ...opts });
    },
  };
}

export async function processRecords(event: SqsEvent, deps: Deps): Promise<SqsBatchResult> {
  const failures: SqsBatchResult["batchItemFailures"] = [];
  for (const record of event.Records) {
    try {
      const e = lineEvent.parse(JSON.parse(record.body));
      const messenger = tolerantMessenger(withRetryKeys(deps.messenger, e.webhookEventId));
      await processLineEvent(e, { ...deps, messenger });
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
