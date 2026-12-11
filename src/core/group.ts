// Bot を追加したグループの発言の処理（仕様書 F-03・F-05・F-12・F-13・F-19・F-23）。担当：B
// グループには返信しない（追加時の案内を除く）。本人への知らせはプッシュメッセージで送る。
// どのグループの情報を誰に見せるかは、AI ではなくここ（プログラム）で決める。
import {
  formatJp,
  groupInfo,
  messageLog,
  proposalWatch,
  swapWatch,
  type AiContextEvent,
  type AiReadResult,
  type GroupInfo,
  type ProposalCandidate,
  type ScheduleEvent,
  type SwapWatch,
} from "../shared/index.js";
import { z } from "zod";
import { logMessage } from "./direct.js";
import { messages } from "./messages.js";
import type { Deps } from "./ports.js";
import { hasScheduleWords, isDecisionWord, isSwapAccept, readJoinReply } from "./prefilter.js";
import { proposalLines } from "./proposal.js";
import { createPending, liffUri, loadEvents, saveAndCheck } from "./schedule.js";

export interface GroupMessage {
  groupId: string;
  /** 発言した人。付いていない発言は発言者不明（交代と参加の返事には使わない） */
  userId?: string;
  messageId?: string;
  text: string;
  quotedMessageId?: string;
}

/** グループの記録を読む。なければ作る */
export async function ensureGroup(deps: Deps, groupId: string): Promise<GroupInfo> {
  const found = await deps.users.getGroup(groupId);
  if (found) return found;
  let name = "グループ";
  try {
    name = await deps.messenger.getGroupName(groupId);
  } catch {
    // 名前が取れなくても続ける
  }
  const group: GroupInfo = { groupId, name, userIds: [], active: true };
  await deps.users.saveGroup(groupInfo.parse(group));
  return group;
}

/** Bot を使っていて（ブロックしていない）、今もグループのメンバーの人だけ（F-13） */
async function membersUsingBot(deps: Deps, group: GroupInfo): Promise<string[]> {
  const ok: string[] = [];
  for (const userId of group.userIds) {
    const user = await deps.users.getUser(userId);
    if (!user || user.blocked) continue;
    let member = false;
    try {
      member = await deps.messenger.isGroupMember(group.groupId, userId);
    } catch {
      member = false;
    }
    if (member) ok.push(userId);
  }
  if (ok.length !== group.userIds.length) {
    // メンバーでなくなった人は外す
    await deps.users.saveGroup({ ...group, userIds: group.userIds.filter((u) => ok.includes(u)) });
  }
  return ok;
}

/** プッシュで送る（ブロックした人には送らない） */
async function pushTo(
  deps: Deps,
  userId: string,
  ms: Parameters<Deps["messenger"]["push"]>[1],
): Promise<void> {
  if (ms.length === 0) return;
  const user = await deps.users.getUser(userId);
  if (!user || user.blocked) return;
  await deps.messenger.push(userId, ms.slice(0, 5));
}

/** そのグループから登録した、これからの予定（AI に渡す。ref は元の発言の ID） */
async function groupContext(deps: Deps, group: GroupInfo): Promise<AiContextEvent[]> {
  const today = deps.now().date;
  const seen = new Map<string, AiContextEvent>();
  for (const userId of group.userIds) {
    for (const e of await loadEvents(deps, userId)) {
      const ref = e.source.messageId;
      if (e.source.type !== "group" || e.source.groupId !== group.groupId || !ref) continue;
      if ((e.endDate ?? e.date) < today || seen.has(ref)) continue;
      seen.set(ref, {
        ref,
        title: e.title,
        kind: e.kind,
        date: e.date,
        startTime: e.startTime,
        endTime: e.endTime,
        place: e.place,
      });
    }
  }
  return [...seen.values()];
}

/** そのグループの、ある発言から登録した予定（全員分） */
async function copiesOf(deps: Deps, group: GroupInfo, ref: string): Promise<ScheduleEvent[]> {
  const out: ScheduleEvent[] = [];
  for (const userId of group.userIds) {
    for (const e of await deps.events.listByUser(userId)) {
      if (e.source.groupId === group.groupId && e.source.messageId === ref) out.push(e);
    }
  }
  return out;
}

export async function handleGroupText(m: GroupMessage, deps: Deps): Promise<void> {
  let group = await ensureGroup(deps, m.groupId);
  if (!group.active) {
    group = { ...group, active: true };
    await deps.users.saveGroup(group);
  }
  // 発言した人が Bot の利用者なら、このグループの利用者として覚える
  const speaker = m.userId ? await deps.users.getUser(m.userId) : null;
  const speakerId = speaker && !speaker.blocked ? speaker.userId : null;
  if (speakerId && !group.userIds.includes(speakerId)) {
    group = { ...group, userIds: [...group.userIds, speakerId] };
    await deps.users.saveGroup(group);
    await deps.users.addUserGroup(speakerId, group.groupId);
  }

  // ① 交代の依頼の後の5件：引き受ける言葉（AI には渡さない）
  const swapHandled = await watchSwaps(deps, group, m);

  // ② 仮の予定がある人の、参加する／しない返事（AI には渡さない）
  if (speakerId && (await handleJoinReply(deps, group, speakerId, m))) return;
  if (swapHandled) return;

  // ③ 日時の提案のあとの「おけ」など：提案の日時で登録する（Issue #5）
  const pending = await loadProposal(deps, group);
  const decision = pending !== null && isDecisionWord(m.text);
  // 候補が1つで、時刻などが書かれていなければ、AI には渡さずその候補に決まったとみなす
  const only = pending?.candidates[0];
  if (decision && pending.candidates.length === 1 && only && !/\d/.test(m.text)) {
    await deps.temp.remove(proposalKey(group.groupId));
    return registerDecided(deps, group, speakerId, m, decidedResult(only), pending.proposerUserId);
  }

  // 予定に関する言葉がない発言は AI に渡さず捨てる（本文は保存しない）。
  // 提案が出ている間の「おけ、16でいこう」は、候補のどれに決まったかを AI に読んでもらう
  if (!hasScheduleWords(m.text) && !decision) return;

  const today = deps.now().date;
  let result: AiReadResult;
  try {
    result = await deps.ai.readMessage({
      text: m.text,
      today,
      upcomingEvents: await groupContext(deps, group),
      ...(decision ? { proposals: pending.candidates } : {}),
    });
  } catch (e) {
    // グループには返信しない。失敗はログだけ（本文は出さない）
    console.error("グループの発言を読めませんでした", e instanceof Error ? e.name : "unknown");
    return;
  }

  switch (result.intent) {
    case "planDecided":
      // 提案が出ていて「決まった」と読めたときだけ、その提案を片づける
      if (decision && result.events.some((e) => e.date)) await deps.temp.remove(proposalKey(group.groupId));
      return registerDecided(deps, group, speakerId, m, result, decision ? pending.proposerUserId : null);
    case "planProposed":
      await saveProposal(deps, group, speakerId, m, result);
      return notifyProposal(deps, group, speakerId, result, false);
    case "swapRequest":
      await openSwapWatch(deps, group, speakerId, m, result);
      return notifyProposal(deps, group, speakerId, result, true);
    case "change":
    case "addDetail":
      return updateTarget(deps, group, result);
    case "cancel":
      return cancelTarget(deps, group, result);
    default:
      return;
  }
}

/** F-03：決まった予定を登録する。シフトは本人だけ。遊びなどは全員（言い出した人は確定、ほかは仮の予定） */
async function registerDecided(
  deps: Deps,
  group: GroupInfo,
  speakerId: string | null,
  m: GroupMessage,
  result: AiReadResult,
  /** 提案から決まった場合の、提案した人（この人も確定にする） */
  proposerId: string | null = null,
): Promise<void> {
  const members = await membersUsingBot(deps, group);
  const eventIds: string[] = [];
  const outbox = new Map<string, Parameters<Deps["messenger"]["push"]>[1]>();
  for (const found of result.events) {
    if (!found.date) continue;
    const targets = found.kind === "shift" ? members.filter((u) => u === speakerId) : members;
    for (const userId of targets) {
      const workplace =
        found.kind === "shift"
          ? ((await deps.users.listWorkplaces(userId)).find((w) => w.groupId === group.groupId) ?? null)
          : null;
      const event: ScheduleEvent = {
        eventId: deps.newId(),
        userId,
        title: found.title,
        kind: found.kind,
        status: userId === speakerId || userId === proposerId ? "confirmed" : "tentative",
        date: found.date,
        startTime: found.startTime,
        endTime: found.endTime,
        endDate: found.endDate,
        vagueTime: found.startTime ? null : found.vagueTime,
        place: found.place,
        workplaceId: workplace?.workplaceId ?? null,
        source: { type: "group", groupId: group.groupId, messageId: m.messageId ?? null },
      };
      const after = await saveAndCheck(deps, event, { groupName: group.name });
      if (!after.merged) eventIds.push(event.eventId);
      const out = [...after.messages];
      // かぶりの通知が出ないときは、登録したことを知らせる（M-28。2026/12/11 リーダー確認済み）
      if (after.plain && !after.merged) {
        const id = await createPending(
          deps,
          userId,
          event.status === "tentative"
            ? { type: "joinTentative", eventId: event.eventId }
            : { type: "undoGroupEvent", eventId: event.eventId },
        );
        out.push(messages.m28GroupSaved(group.name, event, id, liffUri(deps, "/events")));
      }
      if (out.length > 0) outbox.set(userId, [...(outbox.get(userId) ?? []), ...out]);
    }
  }
  await logMessage(deps, { messageId: m.messageId, groupId: group.groupId, userId: speakerId, eventIds });
  for (const [userId, ms] of outbox) await pushTo(deps, userId, ms);
}

const proposalKey = (groupId: string) => `proposal-watch#${groupId}`;

/** いま有効な、このグループの日時の提案（なければ null） */
async function loadProposal(deps: Deps, group: GroupInfo) {
  const parsed = proposalWatch.safeParse(await deps.temp.get(proposalKey(group.groupId)));
  return parsed.success && parsed.data.candidates.length > 0 ? parsed.data : null;
}

/** 決まった提案の候補を、AI の読み取り結果と同じ形にする（そのまま registerDecided に渡すため） */
function decidedResult(c: ProposalCandidate): AiReadResult {
  return {
    intent: "planDecided",
    events: [
      {
        title: c.title,
        kind: c.kind,
        date: c.date,
        startTime: c.startTime,
        endTime: null,
        endDate: null,
        vagueTime: null,
        place: c.place,
      },
    ],
    targetRef: null,
    freeTimeRange: null,
  };
}

/** 日時の提案を一時保存する（新しい提案が出たら上書き。シフトの交代は対象外。本文は保存しない） */
async function saveProposal(
  deps: Deps,
  group: GroupInfo,
  speakerId: string | null,
  m: GroupMessage,
  result: AiReadResult,
): Promise<void> {
  const candidates: ProposalCandidate[] = [];
  for (const e of result.events) {
    if (!e.date || e.kind === "shift") continue;
    candidates.push({ title: e.title, kind: e.kind, date: e.date, startTime: e.startTime, place: e.place });
  }
  if (candidates.length === 0) return;
  await deps.temp.put(
    proposalKey(group.groupId),
    { proposerUserId: speakerId, messageId: m.messageId ?? null, candidates },
    deps.config.proposalWatchSeconds,
  );
}

/** F-23：提案の段階のお知らせ。同じ提案（同じ日時）には1回だけ。候補が複数なら1通にまとめる */
async function notifyProposal(
  deps: Deps,
  group: GroupInfo,
  speakerId: string | null,
  result: AiReadResult,
  swap: boolean,
): Promise<void> {
  const candidates: { date: string; startTime: string | null }[] = [];
  for (const e of result.events) {
    if (!e.date) continue;
    const key = `proposal#${group.groupId}#${e.date}#${e.startTime ?? "-"}`;
    if (await deps.temp.get(key)) continue;
    await deps.temp.put(key, true, 3 * 24 * 60 * 60);
    candidates.push({ date: e.date, startTime: e.startTime });
  }
  if (candidates.length === 0) return;
  for (const userId of await membersUsingBot(deps, group)) {
    if (swap && userId === speakerId) continue;
    const events = await loadEvents(deps, userId);
    const parts = candidates
      .map((c) => ({
        label: c.startTime ? formatJp(c.date, c.startTime) : formatJp(c.date),
        swap,
        lines: proposalLines(c, events, deps.config),
      }))
      .filter((p) => p.lines.length > 0);
    // 前後に予定がない人には送らない
    if (parts.length > 0) await pushTo(deps, userId, [messages.m23Proposal(group.name, parts)]);
  }
}

const swapWatchList = z.array(swapWatch);

/** 交代の依頼を見張り始める（後の5件） */
async function openSwapWatch(
  deps: Deps,
  group: GroupInfo,
  speakerId: string | null,
  m: GroupMessage,
  result: AiReadResult,
): Promise<void> {
  if (!m.messageId) return;
  const first = result.events[0];
  const key = `swap#${group.groupId}`;
  const parsed = swapWatchList.safeParse(await deps.temp.get(key));
  const list = parsed.success ? parsed.data : [];
  list.push({
    requestMessageId: m.messageId,
    requesterUserId: speakerId,
    date: first?.date ?? null,
    startTime: first?.startTime ?? null,
    endTime: first?.endTime ?? null,
    remaining: deps.config.swapWatchCount,
    acceptors: [],
  });
  await deps.temp.put(key, list, 24 * 60 * 60);
}

/** 依頼した人の、その日のシフト（時刻を決める②と、M-19 で使う） */
async function requesterShift(deps: Deps, w: SwapWatch): Promise<ScheduleEvent | null> {
  if (!w.requesterUserId || !w.date) return null;
  const events = await deps.events.listByUser(w.requesterUserId);
  const shifts = events.filter((e) => e.kind === "shift" && e.date === w.date);
  return shifts.find((e) => e.startTime === w.startTime) ?? shifts[0] ?? null;
}

/** F-05：交代の依頼の後の発言を見張る。引き受ける言葉があれば true */
async function watchSwaps(deps: Deps, group: GroupInfo, m: GroupMessage): Promise<boolean> {
  const key = `swap#${group.groupId}`;
  const parsed = swapWatchList.safeParse(await deps.temp.get(key));
  if (!parsed.success || parsed.data.length === 0) return false;
  const accepting = m.userId !== undefined && isSwapAccept(m.text);
  let handled = false;
  const next: SwapWatch[] = [];
  for (const w of parsed.data) {
    if (w.requestMessageId === m.messageId) {
      next.push(w);
      continue;
    }
    const watch = { ...w, remaining: w.remaining - 1 };
    if (accepting && m.userId && m.userId !== w.requesterUserId && !watch.acceptors.includes(m.userId)) {
      watch.acceptors = [...watch.acceptors, m.userId];
      await acceptSwap(deps, group, watch, m.userId);
      handled = true;
    }
    if (watch.remaining > 0) next.push(watch);
  }
  await deps.temp.put(key, next, 24 * 60 * 60);
  return handled;
}

/** 交代を引き受けた人に登録する（時刻：①依頼の発言の時刻 ②依頼した人のシフトの時刻） */
async function acceptSwap(deps: Deps, group: GroupInfo, w: SwapWatch, acceptorId: string): Promise<void> {
  const reqShift = await requesterShift(deps, w);
  const requester =
    reqShift && w.requesterUserId ? { userId: w.requesterUserId, eventId: reqShift.eventId } : null;
  const first = w.acceptors.length === 1;

  // 依頼した人が利用者なら、シフトを外してよいか確認する（M-19。最初に引き受けた人が出たときだけ）
  if (first && reqShift && w.requesterUserId) {
    const id = await createPending(deps, w.requesterUserId, {
      type: "removeShift",
      eventId: reqShift.eventId,
    });
    await pushTo(deps, w.requesterUserId, [messages.m19RemoveShift(group.name, reqShift, id)]);
  }

  const acceptor = await deps.users.getUser(acceptorId);
  if (!acceptor || acceptor.blocked) return;
  if (!(await deps.messenger.isGroupMember(group.groupId, acceptorId).catch(() => false))) return;

  const date = w.date;
  const startTime = w.startTime && w.endTime ? w.startTime : (reqShift?.startTime ?? null);
  const endTime = w.startTime && w.endTime ? w.endTime : (reqShift?.endTime ?? null);
  if (!date || !startTime || !endTime) {
    // 時刻が分からない：日時が分かる発言を転送してもらう（F-24・M-25）
    await deps.temp.put(
      `swapwait#${acceptorId}`,
      { groupId: group.groupId, groupName: group.name, requester, date: date ?? null },
      deps.config.swapForwardSeconds,
    );
    await pushTo(deps, acceptorId, [messages.m25SwapForward(group.name, liffUri(deps, "/events"))]);
    return;
  }
  const wp = (await deps.users.listWorkplaces(acceptorId)).find((x) => x.groupId === group.groupId) ?? null;
  const event: ScheduleEvent = {
    eventId: deps.newId(),
    userId: acceptorId,
    title: `${wp?.name ?? group.name}のシフト`,
    kind: "shift",
    status: "confirmed",
    date,
    startTime,
    endTime,
    endDate: null,
    vagueTime: null,
    place: null,
    workplaceId: wp?.workplaceId ?? null,
    source: { type: "group", groupId: group.groupId, messageId: w.requestMessageId },
  };
  if (!first) {
    // 引き受けた人が複数いて、誰に決まったか分からない：本人に確認する（M-17）
    const id = await createPending(deps, acceptorId, { type: "confirmSwap", event, requester: null });
    await pushTo(deps, acceptorId, [messages.m17SwapConfirm(group.name, event, id)]);
    return;
  }
  const after = await saveAndCheck(deps, event, { groupName: group.name });
  await pushTo(deps, acceptorId, after.messages);
}

/** F-19：仮の予定がある人の、参加する／しない返事。処理したら true */
async function handleJoinReply(
  deps: Deps,
  group: GroupInfo,
  userId: string,
  m: GroupMessage,
): Promise<boolean> {
  const reply = readJoinReply(m.text);
  if (!reply) return false;
  const tentatives = (await loadEvents(deps, userId)).filter(
    (e) => e.status === "tentative" && e.source.groupId === group.groupId,
  );
  if (tentatives.length === 0) return false;

  // どの予定への返事か：①リプライの引用元 ②仮の予定が1つならそれ ③ボタンで選んでもらう（M-26）
  let target: ScheduleEvent | undefined;
  if (m.quotedMessageId) target = tentatives.find((e) => e.source.messageId === m.quotedMessageId);
  if (!target && tentatives.length === 1) target = tentatives[0];
  if (!target) {
    if (reply === "decline") return true; // どれを断ったか分からないときは何もしない
    const shown = tentatives.slice(0, 12);
    const id = await createPending(deps, userId, {
      type: "chooseJoin",
      eventIds: shown.map((e) => e.eventId),
    });
    await pushTo(deps, userId, [messages.m26ChooseJoin(group.name, m.text.slice(0, 30), shown, id)]);
    return true;
  }
  if (reply === "decline") {
    await deps.events.remove(target.eventId);
    return true;
  }
  const after = await saveAndCheck(deps, { ...target, status: "confirmed" }, { groupName: group.name });
  await pushTo(deps, userId, after.messages);
  return true;
}

/** 変更（「やっぱり12時で」）と、後から決まった場所・時刻の書き足し（「場所は天神で」） */
async function updateTarget(deps: Deps, group: GroupInfo, result: AiReadResult): Promise<void> {
  const found = result.events[0];
  if (!result.targetRef || !found) return;
  const isChange = result.intent === "change";
  for (const e of await copiesOf(deps, group, result.targetRef)) {
    const updated: ScheduleEvent = isChange
      ? {
          ...e,
          date: found.date ?? e.date,
          startTime: found.startTime ?? (found.date ? null : e.startTime),
          endTime: found.endTime ?? (found.startTime ? null : e.endTime),
          vagueTime: found.startTime ? null : (found.vagueTime ?? e.vagueTime),
          place: found.place ?? e.place,
        }
      : {
          ...e,
          startTime: e.startTime ?? found.startTime,
          endTime: e.endTime ?? found.endTime,
          vagueTime: (e.startTime ?? found.startTime) ? null : e.vagueTime,
          place: e.place ?? found.place,
        };
    if (!isChange) {
      // 書き足しは確認・通知をしない
      await deps.events.save(updated);
      continue;
    }
    const after = await saveAndCheck(deps, updated, { groupName: group.name });
    // 変更でかぶりがなくなった場合は知らせない（かぶったときだけ知らせる）
    if (!after.plain || after.messages.length > 0) await pushTo(deps, e.userId, after.messages);
  }
}

/** 中止（「中止で」）：そのグループから登録した予定を削除する */
async function cancelTarget(deps: Deps, group: GroupInfo, result: AiReadResult): Promise<void> {
  if (!result.targetRef) return;
  for (const e of await copiesOf(deps, group, result.targetRef)) await deps.events.remove(e.eventId);
}

/** F-22：メンバーが退出したら、その人をグループの利用者から外し、仮の予定を削除する */
export async function handleMemberLeft(deps: Deps, groupId: string, userIds: string[]): Promise<void> {
  const group = await deps.users.getGroup(groupId);
  if (!group) return;
  await deps.users.saveGroup({ ...group, userIds: group.userIds.filter((u) => !userIds.includes(u)) });
  for (const userId of userIds) {
    for (const e of await deps.events.listByUser(userId)) {
      if (e.status === "tentative" && e.source.groupId === groupId) await deps.events.remove(e.eventId);
    }
  }
}

/** F-16：Bot がグループに追加された。案内（M-12）はグループへの応答メッセージで送る */
export async function handleJoin(deps: Deps, groupId: string, replyToken: string | undefined): Promise<void> {
  const group = await ensureGroup(deps, groupId);
  await deps.users.saveGroup({ ...group, active: true });
  if (replyToken) await deps.messenger.reply(replyToken, [messages.m12GroupJoined()]);
}

/** F-17：Bot がグループから外された。そのグループからの収集を止める */
export async function handleLeave(deps: Deps, groupId: string): Promise<void> {
  const group = await deps.users.getGroup(groupId);
  if (group) await deps.users.saveGroup({ ...group, active: false });
}

/** F-21：送信取消。一時保存した発言の ID と、その発言だけを元に登録した予定・確認待ちを消す */
export async function handleUnsend(deps: Deps, messageId: string): Promise<void> {
  const log = messageLog.safeParse(await deps.temp.take(`msg#${messageId}`));
  if (!log.success) return;
  for (const id of log.data.eventIds) await deps.events.remove(id);
  for (const id of log.data.pendingIds) await deps.temp.remove(`pending#${id}`);
}
