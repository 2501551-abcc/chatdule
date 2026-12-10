import { describe, expect, it } from "vitest";
import { buildIcs, escapeText, foldLine, utcStampFromJst } from "./calendar.js";
import { makeEvent } from "./test-helpers.js";

const STAMP = "20261210T000000Z";

/** 折り返しを戻して1行ずつにする */
function unfold(ics: string): string[] {
  return ics.replace(/\r\n /g, "").split("\r\n");
}

/** VEVENT の中の行だけ取り出す（予定が1つのとき） */
function eventOf(ics: string): string[] {
  const lines = unfold(ics);
  return lines.slice(lines.indexOf("BEGIN:VEVENT"), lines.indexOf("END:VEVENT") + 1);
}

describe("buildIcs（F-10 カレンダー反映）", () => {
  it("カレンダーの名前・更新の間隔・日本時間の VTIMEZONE が入る", () => {
    const lines = unfold(buildIcs([], STAMP));
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("X-WR-CALNAME:予定かぶり防止bot");
    expect(lines).toContain("REFRESH-INTERVAL;VALUE=DURATION:PT1H");
    expect(lines).toContain("X-PUBLISHED-TTL:PT1H");
    expect(lines).toContain("BEGIN:VTIMEZONE");
    expect(lines).toContain("TZID:Asia/Tokyo");
    expect(lines).toContain("TZOFFSETTO:+0900");
    expect(lines.at(-2)).toBe("END:VCALENDAR");
  });

  it("行の終わりは CRLF で、最後も CRLF で終わる", () => {
    const ics = buildIcs([makeEvent({})], STAMP);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("確定の予定だけが入り、仮の予定は入らない", () => {
    const ics = buildIcs(
      [
        makeEvent({ eventId: "c1", title: "確定", status: "confirmed" }),
        makeEvent({ eventId: "t1", title: "仮", status: "tentative" }),
      ],
      STAMP,
    );
    expect(ics).toContain("UID:c1@chatdule");
    expect(ics).not.toContain("UID:t1@chatdule");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it("UID は eventId@chatdule、DTSTAMP は渡した時刻になる", () => {
    const lines = eventOf(buildIcs([makeEvent({ eventId: "abc" })], STAMP));
    expect(lines).toContain("UID:abc@chatdule");
    expect(lines).toContain(`DTSTAMP:${STAMP}`);
  });

  it("シフトは始まりから終わりまでの枠になる（日本時間）", () => {
    const lines = eventOf(
      buildIcs(
        [
          makeEvent({
            kind: "shift",
            title: "バイト",
            date: "2026-11-21",
            startTime: "11:00",
            endTime: "17:00",
          }),
        ],
        STAMP,
      ),
    );
    expect(lines).toContain("DTSTART;TZID=Asia/Tokyo:20261121T110000");
    expect(lines).toContain("DTEND;TZID=Asia/Tokyo:20261121T170000");
    expect(lines).toContain("SUMMARY:バイト");
  });

  it("終わりが始まりより早い予定は次の日に終わる（日をまたぐ）", () => {
    const lines = eventOf(
      buildIcs([makeEvent({ date: "2026-12-31", startTime: "22:00", endTime: "05:00" })], STAMP),
    );
    expect(lines).toContain("DTSTART;TZID=Asia/Tokyo:20261231T220000");
    expect(lines).toContain("DTEND;TZID=Asia/Tokyo:20270101T050000");
  });

  it("endDate が次の日なら、その日の終わりの時刻で終わる", () => {
    const lines = eventOf(
      buildIcs(
        [makeEvent({ date: "2026-12-20", startTime: "10:00", endTime: "12:00", endDate: "2026-12-21" })],
        STAMP,
      ),
    );
    expect(lines).toContain("DTSTART;TZID=Asia/Tokyo:20261220T100000");
    expect(lines).toContain("DTEND;TZID=Asia/Tokyo:20261221T120000");
  });

  it("終わり未定の予定は始まりだけ入り、題名に（終わり未定）が付く", () => {
    const lines = eventOf(
      buildIcs([makeEvent({ title: "飲み会", startTime: "19:00", endTime: null })], STAMP),
    );
    expect(lines).toContain("DTSTART;TZID=Asia/Tokyo:20261209T190000");
    expect(lines.some((l) => l.startsWith("DTEND"))).toBe(false);
    expect(lines).toContain("SUMMARY:飲み会（終わり未定）");
  });

  it("日付だけの予定は終日になり、終わりの日は次の日になる", () => {
    const lines = eventOf(
      buildIcs(
        [makeEvent({ title: "旅行の準備", date: "2026-12-31", startTime: null, endTime: null })],
        STAMP,
      ),
    );
    expect(lines).toContain("DTSTART;VALUE=DATE:20261231");
    expect(lines).toContain("DTEND;VALUE=DATE:20270101");
    expect(lines).toContain("SUMMARY:旅行の準備");
  });

  it("何日もある予定は終日になり、最後の日の次の日で終わる", () => {
    const lines = eventOf(
      buildIcs(
        [
          makeEvent({
            title: "旅行",
            date: "2026-12-26",
            startTime: null,
            endTime: null,
            endDate: "2026-12-28",
          }),
        ],
        STAMP,
      ),
    );
    expect(lines).toContain("DTSTART;VALUE=DATE:20261226");
    expect(lines).toContain("DTEND;VALUE=DATE:20261229");
  });

  it("時刻があっても3日以上ある予定は終日になる", () => {
    const lines = eventOf(
      buildIcs(
        [makeEvent({ date: "2026-12-26", startTime: "09:00", endTime: "18:00", endDate: "2026-12-28" })],
        STAMP,
      ),
    );
    expect(lines).toContain("DTSTART;VALUE=DATE:20261226");
    expect(lines).toContain("DTEND;VALUE=DATE:20261229");
  });

  it("あいまいな時刻の予定はその日の終日になり、題名に時間帯が付く", () => {
    const cases = [
      ["morning", "朝"],
      ["noon", "昼"],
      ["afternoon", "午後"],
      ["evening", "夕方"],
      ["night", "夜"],
    ] as const;
    for (const [vague, label] of cases) {
      const lines = eventOf(
        buildIcs([makeEvent({ title: "買い物", startTime: null, endTime: null, vagueTime: vague })], STAMP),
      );
      expect(lines).toContain("DTSTART;VALUE=DATE:20261209");
      expect(lines).toContain("DTEND;VALUE=DATE:20261210");
      expect(lines).toContain(`SUMMARY:買い物（${label}）`);
    }
  });

  it("場所は LOCATION に入り、場所がなければ入らない", () => {
    expect(eventOf(buildIcs([makeEvent({ place: "渋谷" })], STAMP))).toContain("LOCATION:渋谷");
    expect(eventOf(buildIcs([makeEvent({ place: null })], STAMP)).some((l) => l.startsWith("LOCATION"))).toBe(
      false,
    );
  });

  it("題名と場所の \\ ; , 改行 はエスケープされる", () => {
    const lines = eventOf(
      buildIcs([makeEvent({ title: "a,b;c\\d\ne", endTime: "12:00", place: "駅前,2階" })], STAMP),
    );
    expect(lines).toContain("SUMMARY:a\\,b\\;c\\\\d\\ne");
    expect(lines).toContain("LOCATION:駅前\\,2階");
  });

  it("予定は日付と時刻の順に並ぶ", () => {
    const ics = buildIcs(
      [
        makeEvent({ eventId: "late", date: "2026-12-20" }),
        makeEvent({ eventId: "early", date: "2026-12-10" }),
      ],
      STAMP,
    );
    expect(ics.indexOf("UID:early@chatdule")).toBeLessThan(ics.indexOf("UID:late@chatdule"));
  });

  it("長い行は75バイト以内に折り返される", () => {
    const ics = buildIcs([makeEvent({ title: "とても長い題名".repeat(10), endTime: "12:00" })], STAMP);
    for (const line of ics.split("\r\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
    expect(unfold(ics)).toContain(`SUMMARY:${"とても長い題名".repeat(10)}`);
  });
});

describe("escapeText", () => {
  it("\\ ; , 改行 をエスケープする", () => {
    expect(escapeText("a\\b;c,d\r\ne\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
  });
});

describe("foldLine", () => {
  it("75バイト以内の行はそのまま", () => {
    const line = "a".repeat(75);
    expect(foldLine(line)).toBe(line);
  });

  it("76バイトの行は折り返し、続きの行は空白で始まる", () => {
    expect(foldLine("a".repeat(76))).toBe(`${"a".repeat(75)}\r\n a`);
  });

  it("日本語の文字の途中では切らない", () => {
    const line = `SUMMARY:${"あ".repeat(40)}`;
    const folded = foldLine(line);
    for (const part of folded.split("\r\n")) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
      expect(part).not.toContain("�");
    }
    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });
});

describe("utcStampFromJst", () => {
  it("日本時間から9時間戻した UTC の形になる", () => {
    expect(utcStampFromJst({ date: "2026-12-10", time: "15:30" })).toBe("20261210T063000Z");
  });

  it("日本時間の朝9時より前は UTC では前の日になる", () => {
    expect(utcStampFromJst({ date: "2027-01-01", time: "08:05" })).toBe("20261231T230500Z");
  });

  it("日本時間の朝9時ちょうどは UTC の0時", () => {
    expect(utcStampFromJst({ date: "2026-12-10", time: "09:00" })).toBe("20261210T000000Z");
  });
});
