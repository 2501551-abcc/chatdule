import { describe, expect, it } from "vitest";
import type { AiReadResult } from "../shared/index.js";
import { dateOfWeekday, fixWeekdays, hasNumericDate, weekdaysIn } from "./read.js";

const read = (date: string | null, endDate: string | null = null): AiReadResult => ({
  intent: "planDecided",
  events: [
    {
      title: "バイト",
      kind: "shift",
      date,
      startTime: "18:00",
      endTime: null,
      endDate,
      vagueTime: null,
      place: null,
    },
  ],
  targetRef: null,
  freeTimeRange: null,
});
const TODAY = "2026-12-11"; // 金曜

describe("AI が曜日を間違えたときに直す", () => {
  it("「土曜日18からバイト」で AI が火曜（12/15）を返したら、土曜（12/12）に直す", () => {
    expect(fixWeekdays(read("2026-12-15"), "土曜日18からバイト", TODAY).events[0]?.date).toBe("2026-12-12");
  });

  it("曜日が合っていれば、そのまま使う", () => {
    expect(fixWeekdays(read("2026-12-12"), "土曜18時から", TODAY).events[0]?.date).toBe("2026-12-12");
  });

  it("「来週の火曜」は次の月曜から日曜の中の火曜（12/15）", () => {
    expect(fixWeekdays(read("2026-12-22"), "来週の火曜に天神", TODAY).events[0]?.date).toBe("2026-12-15");
    expect(dateOfWeekday(TODAY, 2, "来週の火曜")).toBe("2026-12-15");
    expect(dateOfWeekday(TODAY, 0, "来週の日曜")).toBe("2026-12-20");
    expect(dateOfWeekday(TODAY, 1, "再来週の月曜")).toBe("2026-12-21");
  });

  it("今日と同じ曜日は今日", () => {
    expect(dateOfWeekday(TODAY, 5, "金曜の夜")).toBe(TODAY);
  });

  it("何日も続く予定は、最後の日も同じだけずらす", () => {
    const r = fixWeekdays(read("2026-12-15", "2026-12-16"), "土曜から旅行", TODAY);
    expect(r.events[0]).toMatchObject({ date: "2026-12-12", endDate: "2026-12-13" });
  });

  it("数字の日付がある・曜日が2つ以上ある・毎週・「明日」などがあるときは直さない（AI にまかせる）", () => {
    expect(fixWeekdays(read("2026-12-12"), "明日と火曜にバイト", TODAY).events[0]?.date).toBe("2026-12-12");
    expect(fixWeekdays(read("2026-12-15"), "12/15(土)18時", TODAY).events[0]?.date).toBe("2026-12-15");
    expect(fixWeekdays(read("2026-12-15"), "土曜と火曜にバイト", TODAY).events[0]?.date).toBe("2026-12-15");
    expect(fixWeekdays(read("2026-12-15"), "毎週土曜にバイト", TODAY).events[0]?.date).toBe("2026-12-15");
  });

  it("曜日の書き方（土曜・土曜日・(土)・（土））と、数字の日付を見つける", () => {
    expect(weekdaysIn("土曜日")).toEqual([6]);
    expect(weekdaysIn("（土）と(土)")).toEqual([6]);
    expect(weekdaysIn("明日の夜")).toEqual([]);
    expect(hasNumericDate("12月12日")).toBe(true);
    expect(hasNumericDate("18日")).toBe(true);
    expect(hasNumericDate("日曜18時")).toBe(false);
  });
});
