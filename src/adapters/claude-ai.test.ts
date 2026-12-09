import { describe, expect, it } from "vitest";
import { extractJson } from "./claude-ai.js";

describe("AI の返事から JSON を取り出す", () => {
  it("JSON だけの返事はそのまま読む", () => {
    expect(extractJson('{"intent":"none","events":[]}')).toEqual({ intent: "none", events: [] });
  });

  it("```json で囲まれていても読む", () => {
    expect(extractJson('```json\n{"intent":"none","events":[]}\n```')).toEqual({
      intent: "none",
      events: [],
    });
  });

  it("前後に文が付いていても読む", () => {
    expect(extractJson('読み取りました。\n{"a":1}\n以上です。')).toEqual({ a: 1 });
  });

  it("読めないときのエラーに返事の中身を入れない", () => {
    expect(() => extractJson("土曜11時に天神 {こわれた")).toThrow("AI の返事に JSON がありません");
    expect(() => extractJson("土曜11時に天神 {こわれた}")).toThrow("AI の返事の JSON が読めません");
  });
});
