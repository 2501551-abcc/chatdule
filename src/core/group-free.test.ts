// F-20 みんなの空き時間のテスト（v1.12）。今日は 2026-11-18（水）09:00 とする。
import { describe, expect, it } from "vitest";
import { createTestDeps } from "../adapters/test-deps.js";
import { handleApi } from "./app-api.js";
import { handleDirectMessage } from "./direct.js";
import { handleGroupText } from "./group.js";
import { groupFreeTime } from "./group-free.js";
import { makeEvent } from "./test-helpers.js";

const G = "G1";

/** U1・U2 が Bot の利用者で、グループのメンバー。グループは全部で5人 */
async function setup(events = [] as ReturnType<typeof makeEvent>[]) {
  const t = createTestDeps({ events });
  for (const u of ["U1", "U2"]) {
    await t.addUser(u);
    t.messenger.members.add(`${G}#${u}`);
    await handleGroupText({ groupId: G, userId: u, text: "こんにちは", messageId: `hello-${u}` }, t.deps);
  }
  t.messenger.memberCounts.set(G, 5);
  return t;
}

const busy = (userId: string, startTime: string, endTime: string, extra = {}) =>
  makeEvent({ eventId: `${userId}-${startTime}`, userId, date: "2026-11-19", startTime, endTime, ...extra });

describe("みんなの空き時間（F-20）", () => {
  it("Bot を使っている全員が空いている時間だけを出し、使っていない人の人数を添える", async () => {
    const t = await setup([busy("U1", "08:00", "12:00"), busy("U2", "15:00", "23:00")]);
    const r = await groupFreeTime(t.deps, "U1", G, "これから1週間");
    expect(r).toMatchObject({ userCount: 2, nonUserCount: 3, from: "2026-11-18", to: "2026-11-24" });
    expect(r?.days.find((d) => d.date === "2026-11-19")?.slots).toEqual([{ start: "12:00", end: "15:00" }]);
  });

  it("仮の予定は空き時間をふさがない", async () => {
    const t = await setup([busy("U2", "08:00", "23:00", { status: "tentative" })]);
    const r = await groupFreeTime(t.deps, "U1", G, "これから1週間");
    expect(r?.days.find((d) => d.date === "2026-11-19")?.slots).toEqual([{ start: "08:00", end: "23:00" }]);
  });

  it("「来週」は月曜から日曜まで", async () => {
    const t = await setup();
    const r = await groupFreeTime(t.deps, "U1", G, "来週");
    expect(r).toMatchObject({ from: "2026-11-23", to: "2026-11-29" });
  });

  it("そのグループのメンバーでない人は見られない", async () => {
    const t = await setup();
    await t.addUser("U3");
    expect(await groupFreeTime(t.deps, "U3", G, "今週")).toBeNull();
    const res = await handleApi(
      { method: "GET", path: `/groups/${G}/free`, body: null, userId: "U3", calendarBase: "" },
      t.deps,
    );
    expect(res.status).toBe(404);
  });

  it("画面用：予定の中身（予定名・場所）は返さない", async () => {
    const t = await setup([busy("U2", "15:00", "23:00", { title: "ひみつの予定", place: "天神" })]);
    const res = await handleApi(
      {
        method: "GET",
        path: `/groups/${G}/free`,
        body: null,
        userId: "U1",
        calendarBase: "",
        query: { range: "今週" },
      },
      t.deps,
    );
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/ひみつ|天神/);
  });

  it("「みんなの空き時間」と送ると、グループを選ぶボタン（M-15）が返る", async () => {
    const t = await setup();
    t.deps.liffId = "1234-abcd";
    await handleDirectMessage(
      { userId: "U1", replyToken: "r", messageId: "m1", type: "text", text: "みんなの空き時間" },
      t.deps,
    );
    const m = t.messenger.last();
    expect(m?.text).toBe("どのグループのみんなの空き時間を出しますか？");
    expect(m?.quickReply).toEqual([
      { label: "テストのグループ", uri: "https://liff.line.me/1234-abcd/group-free?groupId=G1" },
    ]);
  });

  it("グループがなければ、追加するよう案内する", async () => {
    const t = createTestDeps();
    await handleDirectMessage(
      { userId: "U1", replyToken: "r", messageId: "m1", type: "text", text: "みんなの空き時間" },
      t.deps,
    );
    expect(t.messenger.last()?.text).toContain("Botを追加したグループがまだありません");
  });
});
