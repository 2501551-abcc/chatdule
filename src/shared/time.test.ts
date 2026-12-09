import { describe, expect, it } from "vitest";
import { addDays, diffDays, fromMinutes, toMinutes } from "./time.js";

describe("time", () => {
  it("時刻と分を変換できる", () => {
    expect(toMinutes("11:30")).toBe(690);
    expect(fromMinutes(690)).toBe("11:30");
  });
  it("形が違う時刻はエラー", () => {
    expect(() => toMinutes("11時")).toThrow();
  });
  it("月や年をまたいで日数を足せる", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(diffDays("2026-12-30", "2027-01-02")).toBe(3);
  });
});

import { formatJp } from "./time.js";

describe("formatJp", () => {
  it("曜日つきで表示する", () => {
    expect(formatJp("2026-11-21", "11:00")).toBe("11/21(土) 11:00");
    expect(formatJp("2026-12-09")).toBe("12/9(水)");
  });
});
