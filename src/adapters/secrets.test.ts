import { GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { beforeEach, describe, expect, it } from "vitest";
import { clearSecretsCache, loadEnvWithSecrets } from "./secrets.js";

function fakeClient(secretString: string) {
  let calls = 0;
  return {
    client: {
      send: (async (command: unknown) => {
        if (!(command instanceof GetSecretValueCommand)) throw new Error("想定していない命令です");
        calls++;
        return { SecretString: secretString };
      }) as never,
    },
    calls: () => calls,
  };
}

const full = JSON.stringify({
  LINE_CHANNEL_SECRET: "s",
  LINE_CHANNEL_ACCESS_TOKEN: "t",
  ANTHROPIC_API_KEY: "k",
});

describe("Secrets Manager からの読み込み", () => {
  beforeEach(() => clearSecretsCache());

  it("SECRET_ID がなければ、環境変数をそのまま使う（手元で動かすとき）", async () => {
    const { client, calls } = fakeClient(full);
    const env = await loadEnvWithSecrets({ USE_FAKES: "true" }, client);
    expect(env).toEqual({ USE_FAKES: "true" });
    expect(calls()).toBe(0);
  });

  it("SECRET_ID があれば、秘密情報を環境変数に足す。2回目は読みに行かない", async () => {
    const { client, calls } = fakeClient(full);
    const env = await loadEnvWithSecrets({ SECRET_ID: "x" }, client);
    expect(env.ANTHROPIC_API_KEY).toBe("k");
    await loadEnvWithSecrets({ SECRET_ID: "x" }, client);
    expect(calls()).toBe(1);
  });

  it("値が空のままなら、足りないキーの名前だけを出してエラーにする", async () => {
    const { client } = fakeClient(
      JSON.stringify({ LINE_CHANNEL_SECRET: "s", LINE_CHANNEL_ACCESS_TOKEN: "", ANTHROPIC_API_KEY: "" }),
    );
    await expect(loadEnvWithSecrets({ SECRET_ID: "x" }, client)).rejects.toThrow(
      "Secrets Manager の値が足りません: LINE_CHANNEL_ACCESS_TOKEN, ANTHROPIC_API_KEY",
    );
  });
});
