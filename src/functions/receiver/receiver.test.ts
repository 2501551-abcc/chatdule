import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { DedupeStore } from "../../adapters/dynamodb.js";
import { receive, type ReceiverDeps } from "./index.js";

const secret = "test-secret";
const sign = (b: string) => createHmac("sha256", secret).update(b).digest("base64");

function setup() {
  const sent: string[] = [];
  const seen = new Set<string>();
  const dedupe: DedupeStore = {
    async markIfNew(id) {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    },
    async forget(id) {
      seen.delete(id);
    },
  };
  const deps: ReceiverDeps = {
    channelSecret: secret,
    queue: {
      async send(body) {
        sent.push(body);
      },
    },
    dedupe,
  };
  return { deps, sent };
}

const body = JSON.stringify({
  destination: "Ubot",
  events: [
    { type: "message", webhookEventId: "w1", source: { type: "user", userId: "U1" } },
    { type: "message", webhookEventId: "w2", source: { type: "user", userId: "U1" } },
  ],
});

describe("① 受付", () => {
  it("署名が正しければ、イベントを1つずつ SQS に入れて 200 を返す", async () => {
    const { deps, sent } = setup();
    const res = await receive({ body, headers: { "x-line-signature": sign(body) } }, deps);
    expect(res.statusCode).toBe(200);
    expect(sent.map((s) => JSON.parse(s).webhookEventId)).toEqual(["w1", "w2"]);
  });

  it("署名が違えば 401 を返し、SQS には入れない", async () => {
    const { deps, sent } = setup();
    const res = await receive({ body, headers: { "x-line-signature": sign("other") } }, deps);
    expect(res.statusCode).toBe(401);
    expect(sent).toEqual([]);
  });

  it("同じイベントが2回届いても、SQS には1回だけ入れる（F-18）", async () => {
    const { deps, sent } = setup();
    const event = { body, headers: { "x-line-signature": sign(body) } };
    await receive(event, deps);
    await receive(event, deps);
    expect(sent).toHaveLength(2);
  });

  it("LINE Developers の「検証」（イベントが空）には 200 を返す", async () => {
    const { deps, sent } = setup();
    const empty = '{"destination":"Ubot","events":[]}';
    const res = await receive({ body: empty, headers: { "x-line-signature": sign(empty) } }, deps);
    expect(res.statusCode).toBe(200);
    expect(sent).toEqual([]);
  });

  it("本文が Base64 で届いても署名を確かめられる", async () => {
    const { deps, sent } = setup();
    const encoded = Buffer.from(body, "utf8").toString("base64");
    const res = await receive(
      { body: encoded, isBase64Encoded: true, headers: { "x-line-signature": sign(body) } },
      deps,
    );
    expect(res.statusCode).toBe(200);
    expect(sent).toHaveLength(2);
  });
});
