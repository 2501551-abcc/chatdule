// 本物と見本の切り替え。USE_FAKES=true なら全部見本で動く。
// USE_FAKES=false のときは、Claude API・LINE・DynamoDB の本物を使う（Lambda の上で動かすとき）。
import { randomUUID } from "node:crypto";
import { nowJst } from "../shared/index.js";
import { defaultConfig } from "../core/config.js";
import type { Deps } from "../core/ports.js";
import { createClaudeAi } from "./claude-ai.js";
import { createConsoleMessenger } from "./console-messenger.js";
import {
  createDocClient,
  createDynamoEventStore,
  createDynamoTempStore,
  createDynamoUserStore,
} from "./dynamodb.js";
import { createFakeAi } from "./fake-ai.js";
import { createLineMessenger } from "./line-messenger.js";
import { createMemoryEventStore, createMemoryTempStore, createMemoryUserStore } from "./memory.js";

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} がありません`);
  return value;
}

export function createDeps(env: NodeJS.ProcessEnv = process.env): Deps {
  const common = {
    now: () => nowJst(),
    newId: () => randomUUID(),
    config: defaultConfig,
    liffId: env.LIFF_ID || null,
  };
  if (env.USE_FAKES !== "false") {
    return {
      ...common,
      ai: createFakeAi(),
      events: createMemoryEventStore(),
      users: createMemoryUserStore(),
      temp: createMemoryTempStore(),
      // Lambda の上では本文をログに出さない（#30-8）
      messenger: createConsoleMessenger(console.log, { hideBody: Boolean(env.AWS_LAMBDA_FUNCTION_NAME) }),
    };
  }
  const db = createDocClient();
  const stateTable = required(env, "STATE_TABLE");
  return {
    ...common,
    ai: createClaudeAi(required(env, "ANTHROPIC_API_KEY")),
    events: createDynamoEventStore(db, required(env, "EVENTS_TABLE")),
    users: createDynamoUserStore(db, stateTable),
    temp: createDynamoTempStore(db, stateTable),
    messenger: createLineMessenger(required(env, "LINE_CHANNEL_ACCESS_TOKEN")),
  };
}
