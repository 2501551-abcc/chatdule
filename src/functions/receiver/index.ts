// ① 受付 Lambda（仕様書 5-2）。署名を確かめて、すぐに 200 を返す。重い処理は SQS に回す。担当A
import { verifyLineSignature } from "../../adapters/line-signature.js";

interface ApiEvent {
  body: string | null;
  headers: Record<string, string | undefined>;
}

export async function handler(event: ApiEvent): Promise<{ statusCode: number; body: string }> {
  const secret = process.env.LINE_CHANNEL_SECRET ?? "";
  const body = event.body ?? "";
  if (!verifyLineSignature(body, event.headers["x-line-signature"], secret)) {
    return { statusCode: 401, body: "invalid signature" };
  }
  // TODO（担当A）: SQS に送る。同じ webhookEventId は一度だけ処理する（F-18）
  return { statusCode: 200, body: "ok" };
}
