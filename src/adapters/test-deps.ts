// テストと npm run fake 用に、見本（AI・LINE・DB）を全部差し込んだ Deps を作る。
import { toEpochSeconds, type AiReadResult, type ScheduleEvent } from "../shared/index.js";
import { defaultConfig } from "../core/config.js";
import type { Deps } from "../core/ports.js";
import { createConsoleMessenger } from "./console-messenger.js";
import { createFakeAi } from "./fake-ai.js";
import { createMemoryEventStore, createMemoryTempStore, createMemoryUserStore } from "./memory.js";

type ReadEvent = AiReadResult["events"][number];

/** AI の読み取り結果を短く書くため（書かなかった項目は null・空） */
export function readResult(
  intent: AiReadResult["intent"],
  events: Partial<ReadEvent>[] = [],
  extra: Partial<AiReadResult> = {},
): AiReadResult {
  return {
    intent,
    events: events.map((e) => ({
      title: "予定",
      kind: "play",
      date: null,
      startTime: null,
      endTime: null,
      endDate: null,
      vagueTime: null,
      place: null,
      ...e,
    })),
    targetRef: null,
    freeTimeRange: null,
    ...extra,
  };
}

export function createTestDeps(
  opts: {
    events?: ScheduleEvent[];
    /** 発言 → AI の読み取り結果。ないものは fixtures/ai の見本を使う */
    reads?: Record<string, AiReadResult>;
    now?: { date: string; time: string };
    print?: (line: string) => void;
  } = {},
) {
  let n = 0;
  const fake = createFakeAi();
  const messenger = createConsoleMessenger(opts.print ?? (() => undefined));
  const events = createMemoryEventStore(opts.events ?? []);
  const users = createMemoryUserStore();
  // 今の時刻。setNow で進められる（一時的な値の期限切れを確かめるため）
  let current = opts.now ?? { date: "2026-11-18", time: "09:00" };
  const setNow = (date: string, time: string) => {
    current = { date, time };
  };
  const temp = createMemoryTempStore(() => toEpochSeconds(current.date, current.time));
  const deps: Deps = {
    ai: {
      ...fake,
      async readMessage(input) {
        return opts.reads?.[input.text] ?? fake.readMessage(input);
      },
    },
    events,
    users,
    temp,
    messenger,
    now: () => current,
    newId: () => `id${++n}`,
    config: defaultConfig,
    liffId: null,
  };
  /** 最後に届いたメッセージ（to 宛て）のボタンの data */
  const button = (label: string, to?: string): string => {
    const list = to ? messenger.sent.filter((s) => s.to === to) : messenger.sent;
    for (let i = list.length - 1; i >= 0; i--) {
      const q = list[i]?.message.quickReply?.find((b) => b.label === label);
      if (q && "data" in q) return q.data;
    }
    throw new Error(`ボタン「${label}」が見つかりません`);
  };
  /** 利用者を作る（友だち追加済み・ブロックなし） */
  const addUser = async (userId: string) => {
    await users.saveUser({ userId, displayName: "", calendarToken: `tok-${userId}`, blocked: false });
  };
  return { deps, messenger, events, users, temp, button, addUser, setNow };
}
