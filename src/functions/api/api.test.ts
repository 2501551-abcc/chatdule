import { describe, expect, it } from "vitest";
import { createTestDeps } from "../../adapters/test-deps.js";
import { route, type HttpEvent } from "./index.js";

const ev = (method: string, rawPath: string, auth?: string): HttpEvent => ({
  rawPath,
  headers: { host: "example.com", authorization: auth },
  requestContext: { http: { method } },
});

const d = () => ({
  deps: createTestDeps().deps,
  verify: async (token: string) => (token === "good" ? "U1" : null),
  page: async () => "<html></html>",
});

describe("④ 画面用 Lambda", () => {
  it("/app は画面の HTML を返す", async () => {
    const res = await route(ev("GET", "/app/events"), d());
    expect(res.headers["content-type"]).toContain("text/html");
  });

  it("ID トークンが確かめられなければ 401", async () => {
    expect((await route(ev("GET", "/api/me"), d())).statusCode).toBe(401);
    expect((await route(ev("GET", "/api/me", "Bearer bad"), d())).statusCode).toBe(401);
  });

  it("確かめられたら本人として処理する", async () => {
    const res = await route(ev("GET", "/api/me", "Bearer good"), d());
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("https://example.com/calendar/");
  });
});
