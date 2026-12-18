import { describe, expect, it } from "vitest";
import { createLineMessenger } from "./line-messenger.js";

function recordingFetch(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe("LINE へのメッセージ送信", () => {
  it("flex があればカード（Flex Message）で送り、text は通知の文（altText）になる。text のボタンは message にする", async () => {
    const { fn, calls } = recordingFetch();
    const messenger = createLineMessenger("token", fn);
    const flex = { type: "carousel" as const, contents: [] };
    await messenger.push("U1", [
      { text: "使い方", flex, quickReply: [{ label: "使い方を見る", text: "使い方" }] },
    ]);
    expect(JSON.parse(String(calls[0]?.init.body)).messages[0]).toEqual({
      type: "flex",
      altText: "使い方",
      contents: flex,
      quickReply: {
        items: [{ type: "action", action: { type: "message", label: "使い方を見る", text: "使い方" } }],
      },
    });
  });

  it("応答メッセージは reply に送り、ボタンは postback にする", async () => {
    const { fn, calls } = recordingFetch();
    const messenger = createLineMessenger("token", fn);
    await messenger.reply("R1", [
      { text: "合ってる？", quickReply: [{ label: "はい", data: "confirm:p1" }] },
    ]);
    expect(calls[0]?.url).toBe("https://api.line.me/v2/bot/message/reply");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      replyToken: "R1",
      messages: [
        {
          type: "text",
          text: "合ってる？",
          quickReply: {
            items: [
              {
                type: "action",
                action: { type: "postback", label: "はい", data: "confirm:p1", displayText: "はい" },
              },
            ],
          },
        },
      ],
    });
  });

  it("プッシュメッセージは push に送る", async () => {
    const { fn, calls } = recordingFetch();
    await createLineMessenger("token", fn).push("U1", [{ text: "かぶってます" }]);
    expect(calls[0]?.url).toBe("https://api.line.me/v2/bot/message/push");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      to: "U1",
      messages: [{ type: "text", text: "かぶってます" }],
    });
  });

  it("LINE がエラーを返したらエラーにする（トークンはエラー文に出さない）", async () => {
    const { fn } = recordingFetch(400);
    await expect(createLineMessenger("secret-token", fn).push("U1", [{ text: "x" }])).rejects.toThrow(
      /^LINE API エラー: push 400$/,
    );
  });
});

describe("カード（Flex）が断られたとき", () => {
  it("400 なら文章だけで送り直す", async () => {
    const bodies: unknown[] = [];
    let n = 0;
    const fn = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      n++;
      return new Response("{}", { status: n === 1 ? 400 : 200 });
    }) as unknown as typeof fetch;
    const messenger = createLineMessenger("token", fn);
    await messenger.reply("R1", [{ text: "かぶってます", flex: { type: "bubble" } }]);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual({ replyToken: "R1", messages: [{ type: "text", text: "かぶってます" }] });
  });

  // 直したリスク（#30-1）：再送キー
  it("再送キーがあれば X-Line-Retry-Key で送る。409（もう送ってある）は成功とする", async () => {
    const { fn, calls } = recordingFetch(409);
    const messenger = createLineMessenger("token", fn);
    const key = "123e4567-e89b-42d3-a456-426614174000";
    await expect(
      messenger.push("U1", [{ text: "登録しました" }], { retryKey: key }),
    ).resolves.toBeUndefined();
    expect(new Headers(calls[0]?.init.headers).get("X-Line-Retry-Key")).toBe(key);
  });

  it("再送キーがなければ付けない。409 はエラーのまま", async () => {
    const { fn, calls } = recordingFetch(409);
    const messenger = createLineMessenger("token", fn);
    await expect(messenger.push("U1", [{ text: "登録しました" }])).rejects.toThrow();
    expect(new Headers(calls[0]?.init.headers).get("X-Line-Retry-Key")).toBeNull();
  });
});
