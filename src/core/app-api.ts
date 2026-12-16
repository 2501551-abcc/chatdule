// ④ 画面用：LIFF の画面（初期設定・予定一覧・予定の編集・文面の選択）からの読み書き（仕様書 4-3・F-01・F-15）。担当：D
// 本人の確認（LIFF の ID トークンの検証）は functions/api で済ませてから、ここに userId を渡す。
// ほかの人の予定・バイト先は読み書きできない（userId が違えば 404）。
import { z } from "zod";
import { messages } from "./messages.js";
import { dateString, eventInput, workplaceInput, type ScheduleEvent } from "../shared/index.js";
import { ensureUser } from "./direct.js";
import { groupFreeRanges, groupFreeTime, groupsOf } from "./group-free.js";
import type { Deps } from "./ports.js";
import { loadEvents, readPending, saveAndCheck } from "./schedule.js";

export interface ApiRequest {
  method: string;
  /** /api より後ろ（例：/events/abc） */
  path: string;
  body: unknown;
  userId: string;
  /** 購読URLの頭（https://…/calendar/） */
  calendarBase: string;
  /** URL の ? より後ろ（例：from=2026-11-01） */
  query?: Record<string, string | undefined>;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

const ok = (body: unknown): ApiResponse => ({ status: 200, body });
const notFound: ApiResponse = { status: 404, body: { error: "見つかりません" } };
const badRequest = (error: string): ApiResponse => ({ status: 400, body: { error } });

const joinBody = z.object({ join: z.boolean() });

export async function handleApi(req: ApiRequest, deps: Deps): Promise<ApiResponse> {
  const { userId } = req;
  const parts = req.path.split("/").filter(Boolean);
  const literal = `${req.method} /${parts.join("/")}`;
  const route =
    literal === "POST /calendar/reissue"
      ? literal
      : `${req.method} /${parts[0] ?? ""}${parts.length > 1 ? "/:id" : ""}${parts[2] ? `/${parts[2]}` : ""}`;
  const id = parts[1] ?? "";

  switch (route) {
    case "GET /me": {
      const user = await ensureUser(deps, userId);
      const workplaces = await deps.users.listWorkplaces(userId);
      return ok({
        calendarUrl: `${req.calendarBase}${user.calendarToken}.ics`,
        workplaces,
        groups: await groupsOf(deps, userId),
      });
    }
    case "POST /calendar/reissue": {
      // 購読URLの再発行。古い URL は使えなくなる
      const user = await ensureUser(deps, userId);
      const next = { ...user, calendarToken: `${deps.newId()}${deps.newId()}`.replace(/-/g, "") };
      await deps.users.saveUser(next);
      return ok({ calendarUrl: `${req.calendarBase}${next.calendarToken}.ics` });
    }
    case "POST /workplaces": {
      const r = workplaceInput.safeParse(req.body);
      if (!r.success) return badRequest("入力の形が正しくありません");
      const groups = await groupsOf(deps, userId);
      // グループは「Bot がいて自分がメンバーのグループ」からだけ選べる
      if (r.data.groupId && !groups.some((g) => g.groupId === r.data.groupId))
        return badRequest("選べないグループです");
      const workplace = { ...r.data, workplaceId: r.data.workplaceId ?? deps.newId(), userId };
      await deps.users.saveWorkplace(workplace);
      return ok(workplace);
    }
    case "DELETE /workplaces/:id":
      await deps.users.removeWorkplace(userId, id);
      return ok({});
    case "GET /events": {
      const events = await loadEvents(deps, userId);
      // from があれば、その日からの予定（過去の予定も見られる。カレンダー表示で使う）。なければ今日から
      const from = dateString.safeParse(req.query?.from);
      const today = from.success ? from.data : deps.now().date;
      const names = new Map<string, string>();
      const list = [];
      for (const e of events.filter((x) => (x.endDate ?? x.date) >= today)) {
        const gid = e.source.groupId;
        if (gid && !names.has(gid)) names.set(gid, (await deps.users.getGroup(gid))?.name ?? "グループ");
        list.push({ ...e, from: gid ? (names.get(gid) ?? "グループ") : "1対1のトーク" });
      }
      list.sort((a, b) => `${a.date}${a.startTime ?? ""}`.localeCompare(`${b.date}${b.startTime ?? ""}`));
      return ok({ events: list });
    }
    case "POST /events": {
      const r = eventInput.safeParse(req.body);
      if (!r.success) return badRequest("入力の形が正しくありません");
      const event: ScheduleEvent = {
        ...r.data,
        eventId: deps.newId(),
        userId,
        status: "confirmed",
        vagueTime: null,
        workplaceId: null,
        source: { type: "manual", groupId: null, messageId: null },
      };
      return ok(await saveWithNotice(deps, event));
    }
    case "PUT /events/:id": {
      const r = eventInput.safeParse(req.body);
      if (!r.success) return badRequest("入力の形が正しくありません");
      const before = await deps.events.get(id);
      if (!before || before.userId !== userId) return notFound;
      const vagueTime = r.data.startTime ? null : before.vagueTime;
      return ok(await saveWithNotice(deps, { ...before, ...r.data, vagueTime }, before));
    }
    case "DELETE /events/:id": {
      const before = await deps.events.get(id);
      if (!before || before.userId !== userId) return notFound;
      await deps.events.remove(id);
      return ok({});
    }
    case "POST /events/:id/join": {
      // 仮の予定の［参加する］［参加しない］
      const r = joinBody.safeParse(req.body);
      const before = await deps.events.get(id);
      if (!r.success) return badRequest("入力の形が正しくありません");
      if (!before || before.userId !== userId || before.status !== "tentative") return notFound;
      if (!r.data.join) {
        await deps.events.remove(id);
        return ok({});
      }
      return ok(await saveWithNotice(deps, { ...before, status: "confirmed" }));
    }
    case "GET /groups": {
      // F-20：みんなの空き時間で選べるグループ
      return ok({ groups: await groupsOf(deps, userId) });
    }
    case "GET /groups/:id/free": {
      // F-20：選んだグループの、Bot を使っている全員が空いている時間（予定の中身は返さない）
      const range = z.enum(groupFreeRanges).safeParse(req.query?.range ?? "これから1週間");
      if (!range.success) return badRequest("期間が正しくありません");
      const result = await groupFreeTime(deps, userId, id, range.data);
      return result ? ok(result) : notFound;
    }
    case "GET /drafts/:id": {
      const p = await readPending(deps, id, false);
      if (!p || p.userId !== userId || p.action.type !== "showDrafts") return notFound;
      return ok({ drafts: p.action.drafts });
    }
    default:
      return notFound;
  }
}

/** 保存してかぶりを判定し、知らせることがあれば1対1のトークに送る（画面にも返す） */
async function saveWithNotice(
  deps: Deps,
  event: ScheduleEvent,
  /** 編集のときの、直す前の予定 */
  before?: ScheduleEvent,
): Promise<{ event: ScheduleEvent; notices: string[] }> {
  const after = await saveAndCheck(deps, event);
  if (after.merged) {
    // まったく同じシフトがもうある（3章：1つにまとめる）。編集なら、直した方を消して1つにする（#20）
    if (before) await deps.events.remove(before.eventId);
    const notice = before
      ? `${messages.m04Already(event, null).text.replace("新しくは登録しませんでした。", "1つにまとめました。")}`
      : messages.m04Already(event, null).text;
    return { event, notices: [notice] };
  }
  if (after.messages.length > 0) await deps.messenger.push(event.userId, after.messages.slice(0, 5));
  return { event, notices: after.messages.map((m) => m.text) };
}
