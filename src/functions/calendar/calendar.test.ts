import { describe, expect, it, vi } from "vitest";
import type { EventStore, UserStore } from "../../core/ports.js";
import { makeEvent } from "../../core/test-helpers.js";
import type { BotUser, ScheduleEvent } from "../../shared/index.js";
import { handler, serveCalendar, tokenFromPath, type CalendarDeps } from "./index.js";

const STAMP = "20261210T000000Z";

function setup(users: BotUser[], events: ScheduleEvent[]): CalendarDeps {
  const userStore: UserStore = {
    async getUser(userId) {
      return users.find((u) => u.userId === userId) ?? null;
    },
    async saveUser() {},
    async findByCalendarToken(token) {
      return users.find((u) => u.calendarToken === token) ?? null;
    },
    async listWorkplaces() {
      return [];
    },
    async saveWorkplace() {},
    async removeWorkplace() {},
    async addUserGroup() {},
    async listUserGroups() {
      return [];
    },
    async getGroup() {
      return null;
    },
    async saveGroup() {},
  };
  const eventStore: EventStore = {
    async listByUser(userId) {
      return events.filter((e) => e.userId === userId);
    },
    async get(eventId) {
      return events.find((e) => e.eventId === eventId) ?? null;
    },
    async save() {},
    async remove() {},
  };
  return { users: userStore, events: eventStore, stamp: STAMP };
}

const alice: BotUser = { userId: "U-alice", displayName: "あき", calendarToken: "tok-alice", blocked: false };
const bob: BotUser = { userId: "U-bob", displayName: "ぼぶ", calendarToken: "tok-bob", blocked: true };

describe("serveCalendar（③ カレンダー Lambda）", () => {
  it("購読URLの文字列が正しければ、その人の予定の .ics を返す", async () => {
    const deps = setup(
      [alice],
      [makeEvent({ eventId: "a1", userId: "U-alice" }), makeEvent({ eventId: "x1", userId: "U-other" })],
    );
    const res = await serveCalendar("tok-alice", deps);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/calendar; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("max-age=900");
    expect(res.body).toContain("BEGIN:VCALENDAR");
    expect(res.body).toContain("UID:a1@chatdule");
    expect(res.body).not.toContain("UID:x1@chatdule");
    expect(res.body).toContain(`DTSTAMP:${STAMP}`);
  });

  it("知らない文字列なら 404 を返す", async () => {
    const res = await serveCalendar("tok-unknown", setup([alice], []));
    expect(res.statusCode).toBe(404);
    expect(res.body).toBe("not found");
  });

  it("ブロックした人の文字列なら 404 を返す", async () => {
    const res = await serveCalendar("tok-bob", setup([bob], [makeEvent({ userId: "U-bob" })]));
    expect(res.statusCode).toBe(404);
  });

  it("空の文字列なら 404 を返す", async () => {
    const res = await serveCalendar("", setup([alice], []));
    expect(res.statusCode).toBe(404);
  });
});

describe("tokenFromPath", () => {
  it("末尾の .ics は外す", () => {
    expect(tokenFromPath("tok-alice.ics")).toBe("tok-alice");
  });

  it(".ics がなければそのまま", () => {
    expect(tokenFromPath("tok-alice")).toBe("tok-alice");
  });

  it("パスに文字列がなければ空になる", () => {
    expect(tokenFromPath(undefined)).toBe("");
  });
});

// 直したリスク（#30-6）：失敗したらログに残して Lambda のエラーにする（アラームが鳴る）。購読URLの文字列は出さない
describe("③ カレンダーの失敗", () => {
  it("DB に届かないときは、購読URLの文字列を出さずにログに残し、エラーにする", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const saved = process.env["EVENTS_TABLE"];
    delete process.env["EVENTS_TABLE"];
    try {
      await expect(handler({ pathParameters: { token: "secret-token.ics" } })).rejects.toThrow(
        "カレンダーを返せませんでした",
      );
      expect(err).toHaveBeenCalled();
      expect(err.mock.calls.flat().join(" ")).not.toContain("secret-token");
    } finally {
      if (saved !== undefined) process.env["EVENTS_TABLE"] = saved;
      err.mockRestore();
    }
  });
});
