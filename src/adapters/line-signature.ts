// LINE の Webhook の署名を確かめる（仕様書 6章 セキュリティ）。
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyLineSignature(
  body: string,
  signature: string | undefined,
  channelSecret: string,
): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", channelSecret).update(body).digest();
  const given = Buffer.from(signature, "base64");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
