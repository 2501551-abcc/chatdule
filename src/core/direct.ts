// 1対1のトークで受け取ったメッセージの処理（仕様書 4-1「判断の順番」・F-06）。
// TODO（担当B）: 0．交代の転送受付（F-24）と、2．画像（シフト表）を足す。
import type { ScheduleEvent } from "../shared/index.js";
import { findClashes } from "./clash.js";
import { messages } from "./messages.js";
import type { Deps } from "./ports.js";
import { hasScheduleWords } from "./prefilter.js";

export async function handleDirectText(
  input: { userId: string; text: string; replyToken: string },
  deps: Deps,
): Promise<void> {
  const { userId, text, replyToken } = input;
  const reply = (...m: Parameters<Deps["messenger"]["reply"]>[1]) => deps.messenger.reply(replyToken, m);

  // 1．決まった言葉
  if (text === "使い方") return reply(messages.m02Usage());
  if (text === "予定") return reply(messages.m13List());

  // 3．予定に関する言葉がなければ AI に渡さない
  if (!hasScheduleWords(text)) return reply(messages.m10Unsupported());

  // 4．AI で読み取る
  const upcoming = await deps.events.listByUser(userId);
  const result = await deps.ai.readMessage({ text, today: deps.today(), upcomingEvents: upcoming });

  if (result.intent === "freeTimeQuestion") {
    // TODO（担当C）: 空き時間（F-09・M-08）
    return reply({ text: "（空き時間の機能は作成中です）" });
  }
  const found = result.events[0];
  if (!found || !found.date) return reply(messages.m07NotFound());

  const event: ScheduleEvent = {
    eventId: deps.newId(),
    userId,
    title: found.title,
    kind: found.kind,
    status: "confirmed",
    date: found.date,
    startTime: found.startTime,
    endTime: found.endTime,
    endDate: found.endDate,
    vagueTime: found.vagueTime,
    place: found.place,
    workplaceId: null,
    source: { type: "direct", groupId: null, messageId: null },
  };
  const pendingId = deps.newId();
  await deps.pending.put(pendingId, event);
  return reply(messages.m03Confirm(event, pendingId));
}

/** M-03 の［はい］［いいえ］が押されたとき */
export async function handleConfirm(
  input: { userId: string; data: string; replyToken: string },
  deps: Deps,
): Promise<void> {
  const [action, pendingId] = input.data.split(":");
  if (!pendingId) return;
  const event = await deps.pending.take(pendingId);
  if (!event || event.userId !== input.userId) return;

  if (action === "reject") return deps.messenger.reply(input.replyToken, [messages.m20Retry()]);

  const existing = await deps.events.listByUser(input.userId);
  await deps.events.save(event);
  const clashes = findClashes(event, existing);
  const first = clashes[0];
  if (first) return deps.messenger.reply(input.replyToken, [messages.m06Clash(event, first.with)]);
  return deps.messenger.reply(input.replyToken, [messages.m04Saved(event)]);
}
