// ④ 画面用の読み書きのテスト（仕様書 4-3・F-01・F-15）
import { describe, expect, it } from "vitest";
import { createTestDeps } from "../adapters/test-deps.js";
import { handleApi } from "./app-api.js";
import { makeEvent } from "./test-helpers.js";

const base = "https://example.com/calendar/";
const call = (
  t: ReturnType<typeof createTestDeps>,
  method: string,
  path: string,
  body: unknown = null,
  userId = "U1",
) => handleApi({ method, path, body, userId, calendarBase: base }, t.deps);

const input = {
  title: "ご飯",
  kind: "play",
  date: "2026-11-21",
  startTime: "18:00",
  endTime: null,
  endDate: null,
  place: null,
};

describe("④ 画面用", () => {
  it("購読URLを返し、再発行すると古い URL は使えなくなる", async () => {
    const t = createTestDeps();
    const me = (await call(t, "GET", "/me")).body as { calendarUrl: string };
    expect(me.calendarUrl.startsWith(base)).toBe(true);
    const old = me.calendarUrl.slice(base.length, -4);
    await call(t, "POST", "/calendar/reissue");
    expect(await t.users.findByCalendarToken(old)).toBeNull();
  });

  it("予定を追加・修正・削除できる。ほかの人の予定はさわれない", async () => {
    const t = createTestDeps();
    const added = (await call(t, "POST", "/events", input)).body as { event: { eventId: string } };
    const id = added.event.eventId;
    expect((await call(t, "PUT", `/events/${id}`, { ...input, place: "天神" })).status).toBe(200);
    expect(t.events.all()[0]?.place).toBe("天神");
    expect((await call(t, "DELETE", `/events/${id}`, null, "U2")).status).toBe(404);
    expect((await call(t, "DELETE", `/events/${id}`)).status).toBe(200);
    expect(t.events.all()).toHaveLength(0);
  });

  it("形がおかしい入力は 400", async () => {
    const t = createTestDeps();
    expect((await call(t, "POST", "/events", { ...input, date: "11月21日" })).status).toBe(400);
  });

  it("予定一覧には、どのトークから登録したかが付く。過ぎた予定は出さない", async () => {
    const t = createTestDeps({
      events: [
        makeEvent({ eventId: "a", userId: "U1", date: "2026-11-21" }),
        makeEvent({ eventId: "b", userId: "U1", date: "2026-11-01" }),
      ],
    });
    const res = (await call(t, "GET", "/events")).body as { events: { eventId: string; from: string }[] };
    expect(res.events.map((e) => [e.eventId, e.from])).toEqual([["a", "1対1のトーク"]]);
  });

  it("from を付けると、その日からの予定（過ぎた予定も）を返す（カレンダー表示用）", async () => {
    const t = createTestDeps({
      events: [
        makeEvent({ eventId: "a", userId: "U1", date: "2026-11-21" }),
        makeEvent({ eventId: "b", userId: "U1", date: "2026-11-01" }),
      ],
    });
    const res = (
      await handleApi(
        {
          method: "GET",
          path: "/events",
          body: null,
          userId: "U1",
          calendarBase: base,
          query: { from: "2026-10-01" },
        },
        t.deps,
      )
    ).body as { events: { eventId: string }[] };
    expect(res.events.map((e) => e.eventId)).toEqual(["b", "a"]);
  });

  it("仮の予定を画面から確定できる", async () => {
    const t = createTestDeps({
      events: [makeEvent({ eventId: "a", userId: "U1", status: "tentative", date: "2026-11-21" })],
    });
    await call(t, "POST", "/events/a/join", { join: true });
    expect(t.events.all()[0]?.status).toBe("confirmed");
  });

  it("バイト先のグループは、自分が見かけられたグループからしか選べない", async () => {
    const t = createTestDeps();
    const wp = { workplaceId: null, name: "カフェ", nameOnShiftTable: "山田", groupId: "G1" };
    expect((await call(t, "POST", "/workplaces", wp)).status).toBe(400);
    await t.users.saveGroup({ groupId: "G1", name: "カフェ", userIds: ["U1"], active: true });
    await t.users.addUserGroup("U1", "G1");
    expect((await call(t, "POST", "/workplaces", wp)).status).toBe(200);
    expect(await t.users.listWorkplaces("U1")).toHaveLength(1);
  });
});
