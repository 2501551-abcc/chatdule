// Bot を追加したグループの発言の処理（仕様書 F-03・F-05・F-12・F-13・F-19・F-23）。担当：B
// グループには返信しない（追加時の案内と、Bot をメンションされたときの参加確認 M-29 を除く）。
// 本人への知らせはプッシュメッセージで送る。
// どのグループの情報を誰に見せるかは、AI ではなくここ（プログラム）で決める。
import {
  addDays,
  diffDays,
  formatJp,
  groupInfo,
  groupInvite,
  messageLog,
  proposalWatch,
  swapWatch,
  type AiContextEvent,
  type AiReadResult,
  type GroupInfo,
  type ProposalCandidate,
  type ProposalWatch,
  type ScheduleEvent,
  type SwapWatch,
} from "../shared/index.js";
import { z } from "zod";
import { logMessage } from "./direct.js";
import { messages } from "./messages.js";
import type { Deps, OutgoingMessage } from "./ports.js";
import { hasBareHours, hasScheduleWords, isAgreement, isSwapAccept, readJoinReply } from "./prefilter.js";
import { proposalLines } from "./proposal.js";
import { readMessage } from "./read.js";
import { createPending, liffUri, loadEvents, saveAndCheck } from "./schedule.js";

export interface GroupMessage {
  groupId: string;
  /** 発言した人。付いていない発言は発言者不明（交代と参加の返事には使わない） */
  userId?: string;
  messageId?: string;
  text: string;
  quotedMessageId?: string;
  /** Bot がメンションされた（text からメンションの部分は取ってある） */
  mentionsBot?: boolean;
  /** グループに返事をするとき（M-29）に使う */
  replyToken?: string;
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
export async function membersUsingBot(deps: Deps, group: GroupInfo): Promise<string[]> {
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

/** 予定を消して、本人に何をしたかを知らせる（v1.15） */
async function removeWithNotice(deps: Deps, e: ScheduleEvent, reason: string): Promise<void> {
  await deps.events.remove(e.eventId);
  await pushTo(deps, e.userId, [messages.m33Removed(e, reason, liffUri(deps, "/events"))]);
}

/** 直した予定を保存して、本人に何をしたか（と、かぶり）を知らせる（v1.15） */
async function updateWithNotice(
  deps: Deps,
  group: GroupInfo,
  before: ScheduleEvent,
  after: ScheduleEvent,
  reason: string,
): Promise<void> {
  const same =
    before.title === after.title &&
    before.date === after.date &&
    before.startTime === after.startTime &&
    before.endTime === after.endTime &&
    before.endDate === after.endDate &&
    before.vagueTime === after.vagueTime &&
    before.place === after.place;
  if (same) return;
  const checked = await saveAndCheck(deps, after, { groupName: group.name });
  await pushTo(deps, after.userId, [
    messages.m32Changed(before, after, reason, liffUri(deps, "/events")),
    ...checked.messages,
  ]);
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

  // Bot をメンションした発言は、参加確認（M-29）を出す（v1.13）
  if (m.mentionsBot) return openInvite(deps, group, speakerId, m);

  // ① 交代の依頼の後の5件：引き受ける言葉（AI には渡さない）
  // 交代の引き受けとして使った発言は、提案への同意や参加の返事には使わない（#31-4）
  if (await watchSwaps(deps, group, m)) return;

  // ② 日時の提案への同意（「おk」など。AI には渡さない）で、予定が決まったとする（v1.17）
  if (await agreeToProposal(deps, group, m)) return;

  // ③ 仮の予定がある人の、参加する／しない返事（AI には渡さない）
  if (speakerId && (await handleJoinReply(deps, group, speakerId, m))) return;

  // 予定に関する言葉がない発言は AI に渡さず捨てる（本文は保存しない）。
  // ただし提案が出ている間（12時間）は、「15か16やね」のような数字だけの時刻も AI に渡す（Issue #7）
  const proposal = await openProposal(deps, group);
  if (!hasScheduleWords(m.text) && !(proposal && hasBareHours(m.text))) return;

  const today = deps.now().date;
  let result: AiReadResult;
  try {
    result = await readMessage(deps, {
      text: m.text,
      today,
      upcomingEvents: await groupContext(deps, group),
      ...(proposal ? { openProposal: proposal.candidates } : {}),
    });
  } catch (e) {
    // グループには返信しない。失敗はログだけ（本文は出さない）
    console.error("グループの発言を読めませんでした", e instanceof Error ? e.name : "unknown");
    return;
  }

  switch (result.intent) {
    case "planDecided":
      // 提案が決まったので、もう同意は待たない（同じ予定を2回登録しない）。
      // ほかの人のシフトなど、提案と関係ない予定のときは待ち続ける（#16）
      // 最初に提案した人と、決めた人（「16でいこう」）を確定にする（#31-1）
      if (proposal && decidesProposal(proposal, result)) {
        await deps.temp.remove(proposalKey(group));
        return registerDecided(deps, group, speakerId, m, result, [
          speakerId,
          proposal.firstProposerUserId ?? proposal.proposerUserId,
        ]);
      }
      return registerDecided(deps, group, speakerId, m, result);
    case "planProposed":
      await rememberProposal(deps, group, m, result);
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
  m: Pick<GroupMessage, "messageId">,
  result: AiReadResult,
  /** 確定の予定にする人（言い出した人のほか、提案に同意した人など） */
  confirmedIds: (string | null)[] = [speakerId],
): Promise<void> {
  const members = await membersUsingBot(deps, group);
  const eventIds: string[] = [];
  const outbox = new Map<string, Parameters<Deps["messenger"]["push"]>[1]>();
  for (const found of result.events) {
    if (!found.date) continue;
    const targets = found.kind === "shift" ? members.filter((u) => u === speakerId) : members;
    for (const userId of targets) {
      // このグループから登録した同じ日時の予定がもうあれば、二重に作らない（#14・SPEC_CHANGES #16）
      if (found.kind !== "shift" && (await hasSameGroupEvent(deps, userId, group.groupId, found))) continue;
      const workplace =
        found.kind === "shift"
          ? ((await deps.users.listWorkplaces(userId)).find((w) => w.groupId === group.groupId) ?? null)
          : null;
      const event: ScheduleEvent = {
        eventId: deps.newId(),
        userId,
        title: found.title,
        kind: found.kind,
        status: confirmedIds.includes(userId) ? "confirmed" : "tentative",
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

/** その人に、このグループから登録した同じ日・同じ開始時刻・同じ種類の予定がもうあるか */
async function hasSameGroupEvent(
  deps: Deps,
  userId: string,
  groupId: string,
  found: AiReadResult["events"][number],
): Promise<boolean> {
  return (await deps.events.listByUser(userId)).some(
    (e) =>
      e.source.type === "group" &&
      e.source.groupId === groupId &&
      e.kind === found.kind &&
      e.date === found.date &&
      e.startTime === found.startTime,
  );
}

/**
 * M-29：Bot をメンションして決めた予定（v1.13）。グループに参加確認を返す。
 * 言い出した人は確定、ほかの利用者は仮の予定で登録し、招待のお知らせ（M-30）を送る。
 */
async function openInvite(
  deps: Deps,
  group: GroupInfo,
  speakerId: string | null,
  m: GroupMessage,
): Promise<void> {
  const answer = async (ms: OutgoingMessage[]) => {
    if (m.replyToken) await deps.messenger.reply(m.replyToken, ms);
  };
  // 予定に関する言葉がない発言は、メンションされても AI に渡さない（6章 プライバシー）
  if (!hasScheduleWords(m.text)) return answer([messages.m29NoDate()]);
  const today = deps.now().date;
  let result: AiReadResult;
  try {
    result = await readMessage(deps, {
      text: m.text,
      today,
      upcomingEvents: await groupContext(deps, group),
    });
  } catch (e) {
    console.error("メンションされた発言を読めませんでした", e instanceof Error ? e.name : "unknown");
    return answer([messages.m11Error()]);
  }
  const found = result.intent === "none" ? undefined : result.events.find((e) => e.date);
  if (!found?.date || !m.messageId) return answer([messages.m29NoDate()]);

  const invite = groupInvite.parse({
    groupId: group.groupId,
    messageId: m.messageId,
    event: {
      title: found.title,
      kind: found.kind === "shift" ? "play" : found.kind,
      date: found.date,
      startTime: found.startTime,
      endTime: found.endTime,
      endDate: found.endDate,
      vagueTime: found.startTime ? null : found.vagueTime,
      place: found.place,
    },
  });
  const inviteId = deps.newId();
  // 予定の日の次の日まで押せる
  const days = Math.max(1, diffDays(today, addDays(invite.event.endDate ?? invite.event.date, 1)) + 1);
  await deps.temp.put(`invite#${inviteId}`, invite, Math.min(days, 60) * 24 * 60 * 60);
  await answer([messages.m29Invite(invite.event, inviteId)]);

  const eventIds: string[] = [];
  for (const userId of await membersUsingBot(deps, group)) {
    const event = inviteEvent(deps, invite, userId, userId === speakerId ? "confirmed" : "tentative");
    const after = await saveAndCheck(deps, event, { groupName: group.name });
    if (!after.merged) eventIds.push(event.eventId);
    if (userId !== speakerId && after.plain && !after.merged) {
      const id = await createPending(deps, userId, { type: "joinTentative", eventId: event.eventId });
      await pushTo(deps, userId, [messages.m30Invited(group.name, event, id, liffUri(deps, "/events"))]);
    } else if (userId === speakerId && after.plain && !after.merged) {
      // 言い出した人にも、何をしたかを1対1で知らせる（M-31。間が短い・かぶるかもはその後に続ける）
      await pushTo(deps, userId, [messages.m31Joined(event, liffUri(deps, "/events")), ...after.messages]);
    } else {
      await pushTo(deps, userId, after.messages);
    }
  }
  await logMessage(deps, { messageId: m.messageId, groupId: group.groupId, userId: speakerId, eventIds });
}

function inviteEvent(
  deps: Deps,
  invite: z.infer<typeof groupInvite>,
  userId: string,
  status: ScheduleEvent["status"],
): ScheduleEvent {
  return {
    eventId: deps.newId(),
    userId,
    ...invite.event,
    status,
    workplaceId: null,
    source: { type: "group", groupId: invite.groupId, messageId: invite.messageId },
  };
}

/**
 * M-29 の［参加］［不参加］が押された（data は inv:{id}:{0|1}）。グループには返事をしない
 * （押した人の名前で「参加します」がグループに出る）。Bot を友だち追加していない人は登録できないので何もしない。
 */
export async function handleGroupPostback(
  deps: Deps,
  input: { groupId: string; userId: string; data: string },
): Promise<void> {
  const [prefix, inviteId, choiceText] = input.data.split(":");
  if (prefix !== "inv" || !inviteId) return;
  const parsed = groupInvite.safeParse(await deps.temp.get(`invite#${inviteId}`));
  if (!parsed.success || parsed.data.groupId !== input.groupId) return;
  const invite = parsed.data;
  const user = await deps.users.getUser(input.userId);
  if (!user || user.blocked) return;
  let group = await ensureGroup(deps, input.groupId);
  if (!group.userIds.includes(user.userId)) {
    // 押せるのはメンバーだけのはずだが、念のため確かめる（F-13）
    if (!(await deps.messenger.isGroupMember(group.groupId, user.userId).catch(() => false))) return;
    group = { ...group, userIds: [...group.userIds, user.userId] };
    await deps.users.saveGroup(group);
    await deps.users.addUserGroup(user.userId, group.groupId);
  }
  const mine = (await copiesOf(deps, group, invite.messageId)).filter((e) => e.userId === user.userId);

  if (choiceText !== "0") {
    // 不参加：その人の分を消して知らせる
    for (const e of mine) await removeWithNotice(deps, e, "［不参加］を押した");
    return;
  }
  const current = mine[0];
  const listUri = liffUri(deps, "/events");
  // もう確定している（言い出した人、または「参加します」の発言を先に処理した）ときも、押したことが分かるように知らせる
  if (current?.status === "confirmed")
    return pushTo(deps, user.userId, [messages.m31Joined(current, listUri, true)]);
  const event = current
    ? { ...current, status: "confirmed" as const }
    : inviteEvent(deps, invite, user.userId, "confirmed");
  const after = await saveAndCheck(deps, event, { groupName: group.name });
  if (after.merged) return pushTo(deps, user.userId, [messages.m04Already(event, listUri)]);
  await pushTo(
    deps,
    user.userId,
    after.plain ? [messages.m31Joined(event, listUri), ...after.messages] : after.messages,
  );
}

/** F-23：提案の段階のお知らせ。同じ提案（同じ日時）には1回だけ。候補が複数なら1通にまとめる */
/** 日時の提案を覚えておく（同意の返事を待つ。Issue #5・v1.17）。新しい提案が来たら上書きする */
async function rememberProposal(
  deps: Deps,
  group: GroupInfo,
  m: GroupMessage,
  result: AiReadResult,
): Promise<void> {
  const candidates: ProposalCandidate[] = [];
  for (const e of result.events) {
    if (!e.date || e.kind === "shift") continue;
    candidates.push({ title: e.title, kind: e.kind, date: e.date, startTime: e.startTime, place: e.place });
  }
  if (candidates.length === 0) return;
  // 同じ日の提案の言い直し（「土曜どう？」→「15か16やね」）なら、最初に提案した人を覚えたままにする（#31-1）
  const before = await openProposal(deps, group);
  const sameDay = before?.candidates.some((b) => candidates.some((c) => c.date === b.date)) ?? false;
  const first =
    sameDay && before ? (before.firstProposerUserId ?? before.proposerUserId) : (m.userId ?? null);
  const value: ProposalWatch = {
    proposerUserId: m.userId ?? null,
    firstProposerUserId: first,
    messageId: m.messageId ?? null,
    candidates,
  };
  await deps.temp.put(proposalKey(group), value, deps.config.proposalWatchHours * 60 * 60);
  // 送信取消されたら、待っている提案も消せるように発言の ID を残す（#31-2）
  await logMessage(deps, { messageId: m.messageId, groupId: group.groupId, userId: m.userId ?? null });
}

/** 決まった予定が、待っている提案の日の予定か（シフトは提案と関係ない） */
function decidesProposal(proposal: ProposalWatch, result: AiReadResult): boolean {
  const dates = new Set(proposal.candidates.map((c) => c.date));
  return result.events.some((e) => e.kind !== "shift" && e.date !== null && dates.has(e.date));
}

function proposalKey(group: Pick<GroupInfo, "groupId">): string {
  return `proposal-watch#${group.groupId}`;
}

/** 今出ている日時の提案（12時間以内）。なければ null。形が違うものは消す */
async function openProposal(deps: Deps, group: GroupInfo): Promise<ProposalWatch | null> {
  const raw = await deps.temp.get(proposalKey(group));
  if (!raw) return null;
  const parsed = proposalWatch.safeParse(raw);
  if (parsed.success) return parsed.data;
  await deps.temp.remove(proposalKey(group));
  return null;
}

/**
 * 提案から一定の時間（12時間）の間に、提案した人以外が同意（「おけ」「いいよ」「それでいこう」など）したら、
 * 予定が決まったとして登録する（Issue #5・v1.17）。提案した人と同意した人は確定、ほかの利用者は仮の予定（M-28）。
 * 日時を含む発言（「16でいこう」のような数字だけの時刻も）は AI に渡す（ここでは決めない）。候補が2つ以上（「15か16」）なら登録しない。
 */
async function agreeToProposal(deps: Deps, group: GroupInfo, m: GroupMessage): Promise<boolean> {
  const p = await openProposal(deps, group);
  if (!p) return false;
  // 別の発言へのリプライは、この提案への返事ではない
  const aboutThis = !m.quotedMessageId || m.quotedMessageId === p.messageId;
  if (!aboutThis || !m.userId || m.userId === p.proposerUserId) return false;
  // 「16でいこう」のように時刻が書かれていれば AI で読む（Issue #7）
  if (hasScheduleWords(m.text) || hasBareHours(m.text) || !isAgreement(m.text)) return false;
  // 候補が2つ以上（「15か16」）なら決めずに、どちらかに決まる発言（「16でいこう」）を待つ
  const only = p.candidates.length === 1 ? p.candidates[0] : undefined;
  if (!only) return false;
  await deps.temp.remove(proposalKey(group));
  const proposer = p.proposerUserId ? await deps.users.getUser(p.proposerUserId) : null;
  const proposerId = proposer && !proposer.blocked ? proposer.userId : null;
  const replier = await deps.users.getUser(m.userId);
  const replierId = replier && !replier.blocked ? replier.userId : null;
  const result: AiReadResult = {
    intent: "planDecided",
    events: [{ ...only, endTime: null, endDate: null, vagueTime: null }],
    targetRef: null,
    freeTimeRange: null,
  };
  await registerDecided(deps, group, proposerId, { messageId: p.messageId ?? undefined }, result, [
    proposerId,
    p.firstProposerUserId ?? null,
    replierId,
  ]);
  return true;
}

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
  // 交代を見張るのは、だれかがバイト先のグループとして設定したグループだけ（F-12①・#31-5）
  if (!(await isWorkplaceGroup(deps, group))) return;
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

/** Bot の利用者のだれかが、このグループをバイト先のグループとして設定しているか */
async function isWorkplaceGroup(deps: Deps, group: GroupInfo): Promise<boolean> {
  for (const userId of group.userIds) {
    const workplaces = await deps.users.listWorkplaces(userId);
    if (workplaces.some((w) => w.groupId === group.groupId)) return true;
  }
  return false;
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
    await removeWithNotice(deps, target, `${group.name}で参加しないと返事した`);
    return true;
  }
  const after = await saveAndCheck(deps, { ...target, status: "confirmed" }, { groupName: group.name });
  await pushTo(
    deps,
    userId,
    after.plain ? [messages.m31Joined(target, liffUri(deps, "/events")), ...after.messages] : after.messages,
  );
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
          // 日付だけの変更（「やっぱり日曜で」）なら、時刻はそのまま（#27）
          startTime: found.startTime ?? e.startTime,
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
    // 何を変えたかを知らせる（v1.15。それまでは、かぶったときだけ知らせていた）
    await updateWithNotice(
      deps,
      group,
      e,
      updated,
      isChange ? `${group.name}で予定が変わった` : `${group.name}で場所や時刻が決まった`,
    );
  }
}

/**
 * F-21：グループの発言が編集された。編集後の内容で読み直して、その発言から登録した予定を直す。
 * その発言から登録した予定がなければ、新しい発言として読む。読み直して予定でなくなったら削除する。
 */
export async function handleGroupEdit(m: GroupMessage, deps: Deps): Promise<void> {
  const group = await deps.users.getGroup(m.groupId);
  const copies = group && m.messageId ? await copiesOf(deps, group, m.messageId) : [];
  if (!group || copies.length === 0) return handleGroupText(m, deps);

  const removeAll = async () => {
    for (const e of copies)
      await removeWithNotice(deps, e, `${group.name}の発言が編集されて、予定ではなくなった`);
  };
  if (!hasScheduleWords(m.text)) return removeAll();
  let result: AiReadResult;
  try {
    result = await readMessage(deps, {
      text: m.text,
      today: deps.now().date,
      upcomingEvents: await groupContext(deps, group),
    });
  } catch (e) {
    console.error("編集された発言を読めませんでした", e instanceof Error ? e.name : "unknown");
    return;
  }
  // 提案への同意で決まった予定は、元の発言が提案のまま。候補が1つなら、その日時に直す（#17）
  const dated = result.events.filter((e) => e.date);
  const found =
    result.intent === "planDecided"
      ? dated[0]
      : result.intent === "planProposed" && dated.length === 1
        ? dated[0]
        : undefined;
  if (!found?.date) return removeAll();
  for (const e of copies) {
    const updated: ScheduleEvent = {
      ...e,
      // バイト先のシフトは「〇〇のシフト」のまま
      title: e.workplaceId ? e.title : found.title,
      date: found.date,
      startTime: found.startTime,
      endTime: found.endTime,
      endDate: found.endDate,
      vagueTime: found.startTime ? null : found.vagueTime,
      place: found.place,
    };
    await updateWithNotice(deps, group, e, updated, `${group.name}の発言が編集された`);
  }
}

/** 中止（「中止で」）：そのグループから登録した予定を削除する */
async function cancelTarget(deps: Deps, group: GroupInfo, result: AiReadResult): Promise<void> {
  if (!result.targetRef) return;
  for (const e of await copiesOf(deps, group, result.targetRef)) {
    await removeWithNotice(deps, e, `${group.name}で中止になった`);
  }
}

/** F-22：メンバーが退出したら、その人をグループの利用者から外し、仮の予定を削除する */
export async function handleMemberLeft(deps: Deps, groupId: string, userIds: string[]): Promise<void> {
  const group = await deps.users.getGroup(groupId);
  if (!group) return;
  await deps.users.saveGroup({ ...group, userIds: group.userIds.filter((u) => !userIds.includes(u)) });
  for (const userId of userIds) {
    for (const e of await deps.events.listByUser(userId)) {
      if (e.status === "tentative" && e.source.groupId === groupId) {
        await removeWithNotice(deps, e, `${group.name}を抜けた`);
      }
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
  // 待っている日時の提案の発言なら、提案も消す（後の「おk」で登録しない：#31-2）
  if (log.data.groupId) {
    const key = proposalKey({ groupId: log.data.groupId });
    const p = proposalWatch.safeParse(await deps.temp.get(key));
    if (p.success && p.data.messageId === messageId) await deps.temp.remove(key);
  }
  for (const id of log.data.eventIds) {
    const e = await deps.events.get(id);
    if (e) await removeWithNotice(deps, e, "元の発言が送信取消された");
  }
  for (const id of log.data.pendingIds) await deps.temp.remove(`pending#${id}`);
}
