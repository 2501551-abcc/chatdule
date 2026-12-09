// 本物と見本の切り替え。USE_FAKES=true なら全部見本で動く。
import { randomUUID } from "node:crypto";
import { todayJst } from "../shared/index.js";
import type { Deps } from "../core/ports.js";
import { createClaudeAi } from "./claude-ai.js";
import { createConsoleMessenger } from "./console-messenger.js";
import { createFakeAi } from "./fake-ai.js";
import { createMemoryEventStore, createMemoryPendingStore } from "./memory.js";

export function createDeps(env: NodeJS.ProcessEnv = process.env): Deps {
  const useFakes = env.USE_FAKES !== "false";
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!useFakes && !apiKey) throw new Error("ANTHROPIC_API_KEY がありません");
  return {
    ai: useFakes || !apiKey ? createFakeAi() : createClaudeAi(apiKey),
    // TODO（担当A）: 本番は DynamoDB 版と LINE 版に差し替える
    events: createMemoryEventStore(),
    pending: createMemoryPendingStore(),
    messenger: createConsoleMessenger(),
    today: () => todayJst(),
    newId: () => randomUUID(),
  };
}
