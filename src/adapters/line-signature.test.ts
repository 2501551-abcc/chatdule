import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyLineSignature } from "./line-signature.js";

describe("verifyLineSignature", () => {
  const secret = "test-secret";
  const body = '{"events":[]}';
  const sign = (b: string) => createHmac("sha256", secret).update(b).digest("base64");

  it("正しい署名なら通す", () => {
    expect(verifyLineSignature(body, sign(body), secret)).toBe(true);
  });
  it("中身が書き換えられていたら通さない", () => {
    expect(verifyLineSignature('{"events":[1]}', sign(body), secret)).toBe(false);
  });
  it("署名がなければ通さない", () => {
    expect(verifyLineSignature(body, undefined, secret)).toBe(false);
  });
});
