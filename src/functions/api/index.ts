// ④ 画面用 Lambda（仕様書 5-2）。LIFF の画面（HTML）を返し、画面からの読み書きを受け付ける。担当：D
//   GET  /app/...   LIFF の画面（apps/liff/index.html）
//   *    /api/...   画面からの読み書き。Authorization: Bearer {LIFF の ID トークン} を必ず確かめる
// 画面は CloudFront＋S3 の代わりに、ここから HTTPS で返す（構成は D-09 で調整中。仕様書の更新が必要）。
import { readFile } from "node:fs/promises";
import { createDeps } from "../../adapters/index.js";
import { verifyIdToken } from "../../adapters/line-login.js";
import { loadEnvWithSecrets } from "../../adapters/secrets.js";
import { handleApi } from "../../core/app-api.js";
import type { Deps } from "../../core/ports.js";

export interface HttpEvent {
  rawPath: string;
  body?: string | null;
  isBase64Encoded?: boolean;
  headers: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  requestContext: { http: { method: string } };
}

export interface HttpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface ApiDeps {
  deps: Deps;
  /** ID トークン → userId（確かめられなければ null） */
  verify: (idToken: string) => Promise<string | null>;
  page: () => Promise<string>;
}

const json = (statusCode: number, body: unknown): HttpResult => ({
  statusCode,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  body: JSON.stringify(body),
});

export async function route(event: HttpEvent, d: ApiDeps): Promise<HttpResult> {
  const method = event.requestContext.http.method;
  const path = event.rawPath;
  if (method === "GET" && (path === "/app" || path.startsWith("/app/"))) {
    return {
      statusCode: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
      body: await d.page(),
    };
  }
  if (!path.startsWith("/api/")) return json(404, { error: "見つかりません" });

  const auth = event.headers.authorization ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const userId = token ? await d.verify(token) : null;
  if (!userId) return json(401, { error: "LINE でログインし直してください" });

  let body: unknown = null;
  if (event.body) {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: "入力の形が正しくありません" });
    }
  }
  const host = event.headers.host ?? "";
  const res = await handleApi(
    {
      method,
      path: path.slice(4),
      body,
      userId,
      calendarBase: `https://${host}/calendar/`,
      query: event.queryStringParameters ?? {},
    },
    d.deps,
  );
  return json(res.status, res.body);
}

let ready: Promise<ApiDeps> | undefined;

async function build(): Promise<ApiDeps> {
  const env = await loadEnvWithSecrets();
  const channelId = env.LIFF_CHANNEL_ID ?? "";
  const liffId = env.LIFF_ID ?? "";
  let html: string | undefined;
  return {
    deps: createDeps(env),
    verify: (idToken) => (channelId ? verifyIdToken(idToken, channelId) : Promise.resolve(null)),
    page: async () => {
      html ??= (await readFile(new URL("./index.html", import.meta.url), "utf8")).replaceAll(
        "__LIFF_ID__",
        liffId,
      );
      return html;
    },
  };
}

export async function handler(event: HttpEvent): Promise<HttpResult> {
  ready ??= build();
  try {
    return await route(event, await ready);
  } catch (e) {
    ready = undefined;
    console.error("画面用の処理で失敗しました", e instanceof Error ? e.message : "unknown");
    return json(500, { error: "ただいま処理できません" });
  }
}
