// F-20 みんなの空き時間（v1.12 で開発範囲に入れた）。担当：C・D
// 選んだグループで Bot を使っている全員が空いている時間を出す。他の人の予定の中身は返さない（時間帯だけ）。
import { addDays } from "../shared/index.js";
import { findFreeTime, type FreeDay } from "./free-time.js";
import { membersUsingBot } from "./group.js";
import type { Deps } from "./ports.js";
import { loadEvents } from "./schedule.js";
import { parseScheduleQuestion } from "./schedule-question.js";

/** 選べる期間 */
export const groupFreeRanges = ["これから1週間", "今週", "来週"] as const;
export type GroupFreeRange = (typeof groupFreeRanges)[number];

export interface GroupFreeResult {
  groupName: string;
  label: string;
  from: string;
  to: string;
  days: FreeDay[];
  /** Bot を使っている人数（自分を含む） */
  userCount: number;
  /** Bot を使っていない人数（分からなければ null） */
  nonUserCount: number | null;
}

/** 自分がメンバーとして覚えられている、Bot がいるグループ */
export async function groupsOf(deps: Deps, userId: string): Promise<{ groupId: string; name: string }[]> {
  const workplaces = await deps.users.listWorkplaces(userId);
  const ids = new Set<string>(await deps.users.listUserGroups(userId));
  for (const w of workplaces) if (w.groupId) ids.add(w.groupId);
  for (const e of await deps.events.listByUser(userId)) if (e.source.groupId) ids.add(e.source.groupId);
  const out: { groupId: string; name: string }[] = [];
  for (const gid of ids) {
    const g = await deps.users.getGroup(gid);
    if (g && g.active && g.userIds.includes(userId)) out.push({ groupId: g.groupId, name: g.name });
  }
  return out;
}

/**
 * みんなの空き時間。見られるのは、そのグループのメンバーである利用者だけ（違えば null）。
 * どのグループの情報を誰に見せるかは、AI ではなくここで決める（F-13）。
 */
export async function groupFreeTime(
  deps: Deps,
  userId: string,
  groupId: string,
  range: GroupFreeRange,
): Promise<GroupFreeResult | null> {
  const group = await deps.users.getGroup(groupId);
  if (!group || !group.active || !group.userIds.includes(userId)) return null;
  const members = await membersUsingBot(deps, group);
  if (!members.includes(userId)) return null;

  const today = deps.now().date;
  const q = range === "これから1週間" ? null : parseScheduleQuestion(`${range}の予定`, today);
  const from = q?.from ?? today;
  const to = q?.to ?? addDays(today, 6);

  // 確定の予定だけでふさぐ（仮の予定は空き時間の計算に含めない）
  const events = [];
  for (const id of members)
    events.push(...(await loadEvents(deps, id)).filter((e) => e.status === "confirmed"));
  const free = findFreeTime({ from, to, events, now: deps.now() }, deps.config);

  let count: number | null = null;
  try {
    count = await deps.messenger.getGroupMemberCount(groupId);
  } catch {
    count = null;
  }
  return {
    groupName: group.name,
    label: range,
    from,
    to,
    days: free.days,
    userCount: members.length,
    nonUserCount: count === null ? null : Math.max(0, count - members.length),
  };
}
