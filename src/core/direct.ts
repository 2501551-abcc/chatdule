// 1対1のトークで受け取ったメッセージの処理（仕様書 4-1「判断の順番」・F-04・F-06・F-24）。担当：B
import {
  addDays,
  messageLog,
  swapForwardWait,
  type BotUser,
  type ScheduleEvent,
  type SwapForwardWait,
  type Workplace,
} from "../shared/index.js";
import { findFreeTime } from "./free-time.js";
import { groupsOf } from "./group-free.js";
import { messages } from "./messages.js";
import type { Deps } from "./ports.js";
import { hasScheduleWords } from "./prefilter.js";
import { parseScheduleQuestion } from "./schedule-question.js";
import { readMessage } from "./read.js";
import { createPending, liffUri, loadEvents, replyOrPush } from "./schedule.js";

export interface DirectMessage {
  userId: string;
  replyToken?: string;
  messageId?: string;
  /** text・image・file 以外（スタンプ・位置情報など）は "other" */
  type: "text" | "image" | "file" | "other";
  text?: string;
}

/** 利用者がいなければ作る（Bot を公開する前に友だち追加した人など） */
export async function ensureUser(deps: Deps, userId: string): Promise<BotUser> {
  const found = await deps.users.getUser(userId);
  if (found) {
    if (!found.blocked) return found;
    const unblocked = { ...found, blocked: false };
    await deps.users.saveUser(unblocked);
    return unblocked;
  }
  const user: BotUser = {
    userId,
    displayName: "",
    calendarToken: `${deps.newId()}${deps.newId()}`,
    blocked: false,
  };
  await deps.users.saveUser(user);
  return user;
}

/** 発言と、そこから作った確認待ち・予定を覚えておく（送信取消のため：F-21） */
export async function logMessage(
  deps: Deps,
  log: {
    messageId?: string;
    groupId: string | null;
    userId: string | null;
    eventIds?: string[];
    pendingIds?: string[];
  },
): Promise<void> {
  if (!log.messageId) return;
  const key = `msg#${log.messageId}`;
  const before = messageLog.safeParse(await deps.temp.get(key));
  const prev = before.success ? before.data : null;
  await deps.temp.put(
    key,
    {
      messageId: log.messageId,
      groupId: log.groupId,
      userId: log.userId,
      eventIds: [...(prev?.eventIds ?? []), ...(log.eventIds ?? [])],
      pendingIds: [...(prev?.pendingIds ?? []), ...(log.pendingIds ?? [])],
    },
    deps.config.messageLogSeconds,
  );
}

export async function handleDirectMessage(m: DirectMessage, deps: Deps): Promise<void> {
  const { userId, replyToken } = m;
  const send = (...ms: Parameters<typeof replyOrPush>[3]) => replyOrPush(deps, replyToken, userId, ms);
  await ensureUser(deps, userId);

  // 0．交代の転送を頼んでから10分以内の発言は、交代の内容として読む（F-24）
  if (m.type === "text" && m.text) {
    const wait = swapForwardWait.safeParse(await deps.temp.get(`swapwait#${userId}`));
    if (wait.success) return handleSwapForward(deps, m, wait.data);
  }

  // 1．決まった言葉
  if (m.type === "text" && m.text === "使い方") {
    const events = liffUri(deps, "/events");
    const settings = liffUri(deps, "/settings");
    return send(messages.m02Usage(events && settings ? { events, settings } : null));
  }
  if (m.type === "text" && m.text === "予定") return send(messages.m13List(liffUri(deps, "/events")));
  // F-20：みんなの空き時間。グループを選ぶボタン（M-15）
  if (m.type === "text" && m.text === "みんなの空き時間") {
    const groups = (await groupsOf(deps, userId)).slice(0, 12);
    return send(
      messages.m15ChooseGroup(
        groups.flatMap((g) => {
          const uri = liffUri(deps, `/group-free?groupId=${encodeURIComponent(g.groupId)}`);
          return uri ? [{ name: g.name, uri }] : [];
        }),
        groups.length,
      ),
    );
  }

  // 1-2．「明日の予定」のように予定を聞かれたら、登録している予定を答える（M-27）
  const question = m.type === "text" && m.text ? parseScheduleQuestion(m.text, deps.now().date) : null;
  if (question) {
    const events = (await loadEvents(deps, userId)).filter((e) => !question.shiftOnly || e.kind === "shift");
    const days: { date: string; events: ScheduleEvent[] }[] = [];
    for (let d = question.from; d <= question.to; d = addDays(d, 1)) {
      const list = events
        .filter((e) => e.date <= d && d <= (e.endDate ?? e.date))
        .sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
      days.push({ date: d, events: list });
    }
    const label = `${question.label}の${question.shiftOnly ? "シフト" : "予定"}`;
    return send(messages.m27Schedule(label, days, liffUri(deps, "/events")));
  }

  // 2．画像・PDF はシフト表として読む
  if ((m.type === "image" || m.type === "file") && m.messageId) {
    return handleShiftTable(deps, userId, m.messageId, replyToken);
  }

  // 3．予定に関する言葉がなければ AI に渡さない
  if (m.type !== "text" || !m.text || !hasScheduleWords(m.text)) return send(messages.m10Unsupported());

  // 4．AI で読み取る
  const today = deps.now().date;
  let result;
  try {
    result = await readMessage(deps, { text: m.text, today, upcomingEvents: [] });
  } catch (e) {
    console.error("AI の読み取りに失敗しました", e instanceof Error ? e.name : "unknown");
    return send(messages.m11Error());
  }

  if (result.intent === "freeTimeQuestion") {
    const range = result.freeTimeRange ?? { from: today, to: addDays(today, 6), label: "これから1週間" };
    const events = await loadEvents(deps, userId);
    const free = findFreeTime({ from: range.from, to: range.to, events, now: deps.now() }, deps.config);
    return send(messages.m08FreeTime(range.label, free));
  }

  const found = result.intent === "none" ? undefined : result.events.find((e) => e.date);
  if (!found || !found.date) return send(messages.m07NotFound());

  let event: ScheduleEvent = {
    eventId: deps.newId(),
    userId,
    title: found.title,
    kind: found.kind,
    status: "confirmed",
    date: found.date,
    startTime: found.startTime,
    endTime: found.endTime,
    endDate: found.endDate,
    vagueTime: found.startTime ? null : found.vagueTime,
    place: found.place,
    workplaceId: null,
    source: { type: "direct", groupId: null, messageId: m.messageId ?? null },
  };
  // シフトなら、どのバイト先のシフトかを決める（2026/12/11 リーダー確認済み）
  if (event.kind === "shift") {
    const workplaces = await deps.users.listWorkplaces(userId);
    // 「カフェ」と「カフェ天神」があれば、長い方（書かれたとおりの方）を選ぶ（#28）
    const named = workplaces
      .filter((w) => m.text?.includes(w.name))
      .sort((a, b) => b.name.length - a.name.length)[0];
    const only = workplaces.length === 1 ? workplaces[0] : undefined;
    const wp = named ?? only;
    if (wp) {
      event = withWorkplace(event, wp);
    } else if (workplaces.length >= 2) {
      const shown = workplaces.slice(0, 11);
      const pendingId = await createPending(deps, userId, {
        type: "confirmShiftAt",
        event,
        workplaceIds: shown.map((w) => w.workplaceId),
      });
      await logMessage(deps, { messageId: m.messageId, groupId: null, userId, pendingIds: [pendingId] });
      return send(
        messages.m03ChooseShiftPlace(
          event,
          shown.map((w) => w.name),
          pendingId,
        ),
      );
    } else {
      const pendingId = await createPending(deps, userId, { type: "confirmEvent", event });
      await logMessage(deps, { messageId: m.messageId, groupId: null, userId, pendingIds: [pendingId] });
      return send(
        messages.m03Confirm(event, pendingId, "［設定］でバイト先を登録すると、店の名前で登録できます"),
      );
    }
  }

  const pendingId = await createPending(deps, userId, { type: "confirmEvent", event });
  await logMessage(deps, { messageId: m.messageId, groupId: null, userId, pendingIds: [pendingId] });
  return send(messages.m03Confirm(event, pendingId));
}

/** シフトにバイト先をつける（名前は「〇〇のシフト」にする） */
export function withWorkplace(event: ScheduleEvent, wp: Workplace): ScheduleEvent {
  return { ...event, workplaceId: wp.workplaceId, title: `${wp.name}のシフト` };
}

/** F-24：交代の内容として読み取り、M-17 で確認する */
async function handleSwapForward(deps: Deps, m: DirectMessage, wait: SwapForwardWait): Promise<void> {
  const send = (...ms: Parameters<typeof replyOrPush>[3]) => replyOrPush(deps, m.replyToken, m.userId, ms);
  let result;
  try {
    result = await readMessage(deps, { text: m.text ?? "", today: deps.now().date, upcomingEvents: [] });
  } catch (e) {
    console.error("AI の読み取りに失敗しました", e instanceof Error ? e.name : "unknown");
    return send(messages.m11Error());
  }
  // 時刻だけの発言（「18時〜22時」）なら、前に分かった日付と組み合わせる
  const found = result.events.find((e) => e.startTime && (e.date ?? wait.date));
  const date = found?.date ?? wait.date;
  if (!found || !date) {
    const dateOnly = result.events.find((e) => e.date)?.date ?? wait.date;
    if (!dateOnly) return send(messages.m07NotFound());
    await deps.temp.put(`swapwait#${m.userId}`, { ...wait, date: dateOnly }, deps.config.swapForwardSeconds);
    return send(messages.m25bSwapNeedTime(dateOnly, liffUri(deps, "/events")));
  }
  await deps.temp.remove(`swapwait#${m.userId}`);
  const workplaces = await deps.users.listWorkplaces(m.userId);
  const wp = workplaces.find((w) => w.groupId === wait.groupId) ?? null;
  const event: ScheduleEvent = {
    eventId: deps.newId(),
    userId: m.userId,
    title: `${wp?.name ?? wait.groupName}のシフト`,
    kind: "shift",
    status: "confirmed",
    date,
    startTime: found.startTime,
    endTime: found.endTime,
    endDate: found.endDate,
    vagueTime: null,
    place: found.place,
    workplaceId: wp?.workplaceId ?? null,
    source: { type: "group", groupId: wait.groupId, messageId: m.messageId ?? null },
  };
  const id = await createPending(deps, m.userId, { type: "confirmSwap", event, requester: wait.requester });
  return send(messages.m17SwapConfirm(wait.groupName, event, id));
}

/** F-04：シフト表。バイト先が2つ以上なら先に選んでもらう（M-18） */
async function handleShiftTable(
  deps: Deps,
  userId: string,
  messageId: string,
  replyToken: string | undefined,
): Promise<void> {
  const workplaces = await deps.users.listWorkplaces(userId);
  const first = workplaces[0];
  if (!first) {
    // 名前が分からないので、先に設定してもらう
    return replyOrPush(deps, replyToken, userId, [messages.m01Welcome(liffUri(deps, "/settings"))]);
  }
  if (workplaces.length >= 2) {
    const shown = workplaces.slice(0, 12);
    const id = await createPending(deps, userId, {
      type: "chooseWorkplace",
      messageId,
      workplaceIds: shown.map((w) => w.workplaceId),
    });
    await logMessage(deps, { messageId, groupId: null, userId, pendingIds: [id] });
    return replyOrPush(deps, replyToken, userId, [
      messages.m18ChooseWorkplace(
        shown.map((w) => w.name),
        id,
      ),
    ]);
  }
  return readShiftTable(deps, userId, first, messageId, replyToken);
}

/** シフト表を読んで M-16 で確認する（本人の分だけ。ほかの人の分は保存しない） */
export async function readShiftTable(
  deps: Deps,
  userId: string,
  workplace: Workplace,
  messageId: string,
  replyToken: string | undefined,
): Promise<void> {
  const send = (...ms: Parameters<typeof replyOrPush>[3]) => replyOrPush(deps, replyToken, userId, ms);
  let shifts;
  try {
    const file = await deps.messenger.getContent(messageId);
    const result = await deps.ai.readShiftTable({
      file,
      nameOnShiftTable: workplace.nameOnShiftTable,
      today: deps.now().date,
    });
    shifts = result.shifts;
  } catch (e) {
    console.error("シフト表を読めませんでした", e instanceof Error ? e.name : "unknown");
    return send(messages.m11Error());
  }
  if (shifts.length === 0) {
    return send(messages.m16NotFound(workplace.nameOnShiftTable, liffUri(deps, "/settings")));
  }
  const events: ScheduleEvent[] = shifts.map((s) => ({
    eventId: deps.newId(),
    userId,
    title: `${workplace.name}のシフト`,
    kind: "shift",
    status: "confirmed",
    date: s.date,
    startTime: s.startTime,
    endTime: s.endTime,
    // 夜勤（22:00〜5:00）は次の日に終わる
    endDate: s.endTime <= s.startTime ? addDays(s.date, 1) : null,
    vagueTime: null,
    place: null,
    workplaceId: workplace.workplaceId,
    source: { type: "shiftTable", groupId: null, messageId },
  }));
  const id = await createPending(deps, userId, { type: "confirmShifts", events });
  await logMessage(deps, { messageId, groupId: null, userId, pendingIds: [id] });
  return send(messages.m16Shifts(events, id));
}

/** F-01：友だち追加。あいさつと使い方（M-01）を送る */
export async function handleFollow(
  deps: Deps,
  userId: string,
  replyToken: string | undefined,
): Promise<void> {
  await ensureUser(deps, userId);
  await replyOrPush(deps, replyToken, userId, [messages.m01Welcome(liffUri(deps, "/settings"))]);
}

/** F-17：ブロックされた。その人への通知と、その人のための収集・登録を止める */
export async function handleUnfollow(deps: Deps, userId: string): Promise<void> {
  const user = await deps.users.getUser(userId);
  if (user) await deps.users.saveUser({ ...user, blocked: true });
}
