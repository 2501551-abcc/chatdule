// ボタン（postback）が押されたときの処理（仕様書 4-1）。data は「pendingId:何番目のボタンか」。
import { messages } from "./messages.js";
import type { ScheduleEvent } from "../shared/index.js";
import type { Deps, OutgoingMessage } from "./ports.js";
import { logMessage, readShiftTable, withWorkplace } from "./direct.js";
import { createPending, liffUri, readPending, replyOrPush, saveAndCheck } from "./schedule.js";

export async function handlePostback(
  input: { userId: string; data: string; replyToken?: string },
  deps: Deps,
): Promise<void> {
  const { userId, replyToken } = input;
  const [pendingId, choiceText] = input.data.split(":");
  const choice = Number(choiceText);
  if (!pendingId || !Number.isInteger(choice)) return;
  const send = (ms: OutgoingMessage[]) => replyOrPush(deps, replyToken, userId, ms);

  // ［文面を見る］は何度でも押せるように消さない
  const peek = await readPending(deps, pendingId, false);
  if (!peek || peek.userId !== userId) return;
  if (peek.action.type === "showDrafts") return send(messages.draftsAsText(peek.action.drafts));

  const record = await readPending(deps, pendingId, true);
  if (!record) return;
  const action = record.action;

  switch (action.type) {
    case "confirmEvent": {
      // M-03［はい］［いいえ］
      if (choice !== 0) return send([messages.m20Retry()]);
      const after = await saveAndCheck(deps, action.event);
      if (after.merged) return send([messages.m04Already(action.event, liffUri(deps, "/events"))]);
      await rememberSource(deps, action.event);
      return send(after.plain ? [messages.m04Saved(action.event), ...after.messages] : after.messages);
    }
    case "confirmShiftAt": {
      // M-03c［{バイト先}で登録］…［バイト先なしで登録］［登録しない］
      const ids = action.workplaceIds;
      if (choice > ids.length) return send([messages.m05Cancelled()]);
      let event = action.event;
      if (choice < ids.length) {
        const wp = (await deps.users.listWorkplaces(userId)).find((w) => w.workplaceId === ids[choice]);
        if (wp) event = withWorkplace(event, wp);
      }
      const after = await saveAndCheck(deps, event);
      if (after.merged) return send([messages.m04Already(event, liffUri(deps, "/events"))]);
      await rememberSource(deps, event);
      return send(after.plain ? [messages.m04Saved(event), ...after.messages] : after.messages);
    }
    case "confirmShifts": {
      // M-16［登録する］［やめる］
      if (choice !== 0) return send([messages.m05Cancelled()]);
      const notes: OutgoingMessage[] = [];
      const saved: typeof action.events = [];
      const already: typeof action.events = [];
      for (const e of action.events) {
        const after = await saveAndCheck(deps, e);
        (after.merged ? already : saved).push(e);
        if (!after.merged) await rememberSource(deps, e);
        notes.push(...after.messages);
      }
      return send([messages.m04SavedMany(saved, already), ...notes]);
    }
    case "chooseWorkplace": {
      // M-18［バイト先1］［バイト先2］…
      const workplaceId = action.workplaceIds[choice];
      const workplace = (await deps.users.listWorkplaces(userId)).find((w) => w.workplaceId === workplaceId);
      if (!workplace) return;
      return readShiftTable(deps, userId, workplace, action.messageId, replyToken);
    }
    case "confirmSwap": {
      // M-17［はい］［いいえ］
      if (choice !== 0) return send([messages.m05Cancelled()]);
      const after = await saveAndCheck(deps, action.event);
      if (after.merged) await send([messages.m04Already(action.event, liffUri(deps, "/events"))]);
      else await send(after.plain ? [messages.m04Saved(action.event), ...after.messages] : after.messages);
      const req = action.requester;
      if (req) {
        const shift = await deps.events.get(req.eventId);
        if (shift) {
          const id = await createPending(deps, req.userId, { type: "removeShift", eventId: shift.eventId });
          const group = action.event.source.groupId
            ? await deps.users.getGroup(action.event.source.groupId)
            : null;
          await deps.messenger.push(req.userId, [
            messages.m19RemoveShift(group?.name ?? "グループ", shift, id),
          ]);
        }
      }
      return;
    }
    case "removeShift": {
      // M-19［外す］［外さない］
      if (choice !== 0) return;
      const shift = await deps.events.get(action.eventId);
      if (!shift || shift.userId !== userId) return;
      await deps.events.remove(shift.eventId);
      return send([messages.m33Removed(shift, "シフトの交代が決まった", liffUri(deps, "/events"))]);
    }
    case "sameEvent": {
      // M-24［同じ］［別の予定］
      if (choice !== 0) return;
      const drop = await deps.events.get(action.dropEventId);
      if (!drop || drop.userId !== userId) return;
      // 残す予定に足りないこと（場所・終わりの時刻）は、消す予定から書き写す（実機テスト 1-20）
      const keep = await deps.events.get(action.keepEventId);
      if (keep && keep.userId === userId) {
        const endFromDrop = keep.endTime === null && drop.endTime !== null;
        await deps.events.save({
          ...keep,
          place: keep.place ?? drop.place,
          endTime: endFromDrop ? drop.endTime : keep.endTime,
          endDate: endFromDrop ? drop.endDate : keep.endDate,
        });
      }
      await deps.events.remove(drop.eventId);
      return send([messages.m33Removed(drop, "同じ予定なので1つにまとめた", liffUri(deps, "/events"))]);
    }
    case "joinTentative": {
      // M-14［参加する］［参加しない］
      const event = await deps.events.get(action.eventId);
      if (!event || event.userId !== userId) return;
      if (choice !== 0) {
        await deps.events.remove(event.eventId);
        return send([messages.m33Removed(event, "［参加しない］を押した", liffUri(deps, "/events"))]);
      }
      const after = await saveAndCheck(deps, { ...event, status: "confirmed" });
      return send(after.plain ? [messages.m04Saved(event), ...after.messages] : after.messages);
    }
    case "undoGroupEvent": {
      // M-28［取り消す］
      const event = await deps.events.get(action.eventId);
      if (choice !== 0 || !event || event.userId !== userId) return;
      await deps.events.remove(event.eventId);
      return send([messages.m28Undone(event)]);
    }
    case "chooseJoin": {
      // M-26［予定1］［予定2］…［どれでもない］
      const eventId = action.eventIds[choice];
      if (!eventId) return;
      const event = await deps.events.get(eventId);
      if (!event || event.userId !== userId) return;
      const after = await saveAndCheck(deps, { ...event, status: "confirmed" });
      return send(after.plain ? [messages.m04Saved(event), ...after.messages] : after.messages);
    }
  }
}

/**
 * ［はい］などで登録した予定を、元の発言の記録に足す。
 * 元の発言が送信取消されたら、予定を消して M-33 で知らせられるように（F-21・4-1。#19）
 */
async function rememberSource(deps: Deps, event: ScheduleEvent): Promise<void> {
  const messageId = event.source.messageId;
  if (!messageId) return;
  await logMessage(deps, {
    messageId,
    groupId: event.source.groupId,
    userId: event.userId,
    eventIds: [event.eventId],
  });
}
