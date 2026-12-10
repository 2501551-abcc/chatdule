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
