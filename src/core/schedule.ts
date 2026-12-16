// 予定を登録するときの共通の処理（① 受付・② 処理・LIFF のどこからでも使う）。
// かぶり判定（clash.ts）の結果を、送るメッセージ（M-04・M-06・M-14・M-22・M-24）に直す。
import { pendingRecord, type PendingAction, type ScheduleEvent } from "../shared/index.js";
import { findClashes, type Clash } from "./clash.js";
import { messages } from "./messages.js";
import type { Deps, OutgoingMessage } from "./ports.js";

/** LIFF の画面の URL（LIFF がまだなければ null） */
export function liffUri(deps: Deps, path: string): string | null {
  return deps.liffId ? `https://liff.line.me/${deps.liffId}${path}` : null;
}

/** 確認待ちを作って、その ID を返す */
export async function createPending(deps: Deps, userId: string, action: PendingAction): Promise<string> {
  const id = deps.newId();
  await deps.temp.put(`pending#${id}`, { userId, action }, deps.config.pendingSeconds);
  return id;
}

/** 確認待ちを読む。consume が true なら読むと同時に消す */
export async function readPending(
  deps: Deps,
  id: string,
  consume: boolean,
): Promise<{ userId: string; action: PendingAction } | null> {
  const raw = consume ? await deps.temp.take(`pending#${id}`) : await deps.temp.get(`pending#${id}`);
  const r = pendingRecord.safeParse(raw);
  return r.success ? r.data : null;
}

/** 予定の終わりの日 */
const lastDay = (e: ScheduleEvent) => e.endDate ?? e.date;

/**
 * 利用者の予定を読む。確定されないまま日時を過ぎた仮の予定は、ここで消す（F-19）。
 */
export async function loadEvents(deps: Deps, userId: string): Promise<ScheduleEvent[]> {
  const now = deps.now();
  const all = await deps.events.listByUser(userId);
  const kept: ScheduleEvent[] = [];
  for (const e of all) {
    const passed =
      lastDay(e) < now.date ||
      (lastDay(e) === now.date && e.startTime !== null && e.startTime < now.time && !e.endDate);
    if (e.status === "tentative" && passed) await deps.events.remove(e.eventId);
    else kept.push(e);
  }
  return kept;
}

/** 応答メッセージで送る。失敗したらプッシュメッセージで送り直す（4-2） */
export async function replyOrPush(
  deps: Deps,
  replyToken: string | undefined,
  userId: string,
  ms: OutgoingMessage[],
): Promise<void> {
  if (ms.length === 0) return;
  const list = ms.slice(0, 5);
  if (replyToken) {
    try {
      await deps.messenger.reply(replyToken, list);
      return;
    } catch {
      // 応答の期限切れなど。プッシュで送り直す
    }
  }
  await deps.messenger.push(userId, list);
}

/** 予定の重さ（F-14）。シフトは動かせない */
const isFixed = (e: ScheduleEvent) => e.kind === "shift";

/** M-06 を作る（調整案は AI。失敗しても通知は送る） */
async function clashMessage(
  deps: Deps,
  event: ScheduleEvent,
  others: ScheduleEvent[],
): Promise<OutgoingMessage> {
  const first = others[0];
  let proposal: string | null = null;
  let button: Parameters<typeof messages.m06Clash>[3] = null;
  if (first) {
    // どちらを動かすか：シフトでない方。どちらも動かせるなら新しく入った方
    const [movable, fixed] = isFixed(event) && !isFixed(first) ? [first, event] : [event, first];
    try {
      const adj = await deps.ai.suggestAdjustment({ movable, fixed });
      proposal = adj.proposal || null;
      if (adj.drafts.length > 0) {
        const id = await createPending(deps, event.userId, { type: "showDrafts", drafts: adj.drafts });
        const uri = liffUri(deps, `/drafts?id=${id}`);
        button = uri ? { label: "文面を見る", uri } : { label: "文面を見る", data: `${id}:0` };
      }
    } catch (e) {
      console.error("調整案を作れませんでした", e instanceof Error ? e.name : "unknown");
    }
  }
  return messages.m06Clash(event, others, proposal, button);
}

export interface AfterSave {
  /** 利用者に送るメッセージ */
  messages: OutgoingMessage[];
  /** 確実なかぶり・同じ予定の確認がなかった（M-04 を送ってよい） */
  plain: boolean;
  /** 同じシフトが2回届いたので、新しい方を登録しなかった */
  merged: boolean;
}

/**
 * 予定を保存して、かぶりを判定する（F-07）。
 * groupName は仮の予定の確認（M-14）に使う。
 */
export async function saveAndCheck(
  deps: Deps,
  event: ScheduleEvent,
  opts: { groupName?: string } = {},
): Promise<AfterSave> {
  const existing = await loadEvents(deps, event.userId);
  const clashes = findClashes(event, existing, deps.config);
  const byKind = (k: Clash["kind"]) => clashes.filter((c) => c.kind === k);

  const same = byKind("same")[0];
  if (same && event.kind === "shift" && same.with.kind === "shift") {
    // 同じシフトが2回届いた：確認せずに1つにまとめる
    return { messages: [], plain: true, merged: true };
  }
  await deps.events.save(event);

  if (same) {
    const id = await createPending(deps, event.userId, {
      type: "sameEvent",
      keepEventId: same.with.eventId,
      dropEventId: event.eventId,
    });
    return { messages: [messages.m24Same(event, same.with, id)], plain: false, merged: false };
  }

  const certain = byKind("certain").map((c) => c.with);
  if (event.status === "tentative") {
    // 仮の予定は、確定した予定と確実にかぶったときだけ参加を確認する（M-14）
    const first = certain[0];
    if (!first) return { messages: [], plain: true, merged: false };
    const id = await createPending(deps, event.userId, { type: "joinTentative", eventId: event.eventId });
    return {
      messages: [messages.m14Tentative(opts.groupName ?? "グループ", event, first, id)],
      plain: false,
      merged: false,
    };
  }
  if (certain.length > 0) {
    return { messages: [await clashMessage(deps, event, certain)], plain: false, merged: false };
  }

  const notes: OutgoingMessage[] = [];
  const maybe = byKind("maybe").map((c) => c.with);
  if (maybe.length > 0) notes.push(messages.m22Maybe(event, ...maybe));
  for (const c of byKind("shortGap")) {
    const [first, second] = c.order === "otherFirst" ? [c.with, event] : [event, c.with];
    notes.push(messages.m22ShortGap(first, second, c.gapMinutes ?? 0, c.order !== "otherFirst"));
  }
  return { messages: notes, plain: true, merged: false };
}
