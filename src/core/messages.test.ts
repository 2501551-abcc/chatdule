import { describe, expect, it } from "vitest";
import { messages, whenSpanText } from "./messages.js";

const base = { date: "2026-12-12", vagueTime: null, endDate: null, place: null };

describe("日時の表示（M-03・M-04）", () => {
  it("開始と終了が分かれば「18:00〜22:00」まで出す", () => {
    expect(whenSpanText({ ...base, startTime: "18:00", endTime: "22:00" })).toBe("12/12(土) 18:00〜22:00");
  });
  it("終わり未定なら開始時刻だけ", () => {
    expect(whenSpanText({ ...base, startTime: "19:00", endTime: null })).toBe("12/12(土) 19:00");
  });
  it("日をまたぐ夜勤は終わりの日付も出す", () => {
    expect(whenSpanText({ ...base, startTime: "22:00", endTime: "05:00", endDate: "2026-12-13" })).toBe(
      "12/12(土) 22:00〜12/13(日) 05:00",
    );
  });
  it("時刻がなければ従来どおり（夕方・終日）", () => {
    expect(whenSpanText({ ...base, startTime: null, endTime: null, vagueTime: "evening" })).toBe(
      "12/12(土) 夕方",
    );
    expect(whenSpanText({ ...base, startTime: null, endTime: null })).toBe("12/12(土)");
  });
  it("M-03 の確認文に終了時刻が入る", () => {
    const m = messages.m03Confirm({ ...base, startTime: "18:00", endTime: "22:00", place: "天神" }, "p1");
    expect(m.text).toBe("12/12(土) 18:00〜22:00 天神で合ってる？");
  });
  it("M-04 の登録完了に終了時刻が入る", () => {
    const m = messages.m04Saved({ ...base, startTime: "18:00", endTime: "22:00", title: "バイト" });
    expect(m.text).toBe("12/12(土) 18:00〜22:00 バイトを登録しました。");
  });
});
