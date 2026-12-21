import { isSummaryMessage, type ModelMessage } from "ai";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { createAssistant } from "@/lib/agent/agent";
import { liveSources } from "@/lib/market/sources";
import { conversation, organization, user } from "@/db/schema";
import { createTestDb } from "@/test/db";
import { compactHistory } from "./compaction";
import { createConversation, getConversation } from "./conversations";

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const member = () => ({ db: testDb.db, organizationId: "org", userId: "member" });
const post = "/channels/posts/7fcc28bd-a913-4406-906c-4cfd91361aef";
const turns = (start: number, count: number) => Array.from({ length: count }, (_, n): ModelMessage[] => [
  { role: "user", content: "user " + (n + start) },
  { role: "assistant", content: `${"خ".repeat(8100)} ${n + start === 0 ? "[منبع](" + post + ")" : ""}` },
]).flat();
const current: ModelMessage = { role: "user", content: "امروز چطور؟" };
beforeAll(async () => {
  testDb = await createTestDb();
  await testDb.db.insert(organization).values({ id: "org", name: "test", slug: "test", createdAt: new Date() });
  await testDb.db.insert(user).values({ id: "member", name: "test", email: "test@example.com", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
}, 60000);
afterAll(() => testDb.close());

it("sends one light request across two long turns through the actual SDK and gateway adapter", async () => {
  const { id } = await createConversation(member(), "web");
  const calls: { model: string; messages: unknown[] }[] = [];
  vi.stubEnv("LLM_GATEWAY_API_KEY", "test-only");
  vi.stubEnv("LLM_GATEWAY_URL", "https://gateway.invalid/v1");
  vi.stubEnv("MODEL_LIGHT", "light");
  vi.stubEnv("MODEL_AGENT", "agent");
  vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push(body);
    return Response.json({
      id: "mock", created: 1, model: body.model,
      choices: [{ index: 0, message: { role: "assistant", content: body.model === "light" ? "خلاصه تست" : "پاسخ" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 },
    });
  });
  try {
    for (const count of [2, 8, 9]) {
      const agent = createAssistant(member(), liveSources, "/assistant", false, "", {}, "agent", id);
      await agent.generate({ messages: [...turns(0, count), current] });
    }
    expect(calls.map(c => c.model)).toEqual(["agent", "light", "agent", "agent"]);
    for (const call of calls.slice(2)) {
      expect(JSON.stringify(call.messages)).toContain("خلاصه تست");
      expect(JSON.stringify(call.messages)).toContain(post);
      expect(JSON.stringify(call.messages)).not.toContain("user 0");
    }
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("keeps ordinary chats free, reuses the saved prefix and preserves exact source paths independently of model output", async () => {
  const { id } = await createConversation(member(), "web");
  const generate = vi.fn<() => Promise<string>>(async () => "خلاصه بدون اشاره به منبع");
  const original = [...turns(0, 8), current];
  const short = [...turns(0, 2), current];
  expect(await compactHistory(member(), id, short, undefined, generate)).toEqual(short);
  expect(generate).not.toHaveBeenCalled();
  const result = await compactHistory(member(), id, original, undefined, generate);
  expect(isSummaryMessage(result[0])).toBe(true);
  expect(result[0].content).toContain(post);
  expect(result.slice(1)).toEqual(original.slice(8));
  expect(original[1].content).toContain(post);
  expect((await getConversation(member(), id)).summary?.count).toBe(8);
  const extended = [...turns(0, 9), current];
  const reused = await compactHistory(member(), id, extended, undefined, generate);
  expect(reused[0]).toEqual(result[0]);
  expect(reused.slice(1)).toEqual(extended.slice(8));
  expect(generate).toHaveBeenCalledTimes(1);

  const changed = [...extended];
  changed[0] = { role: "user", content: "edited" };
  expect(await compactHistory(member(), id, changed, undefined, generate)).toEqual(changed);
  expect(await compactHistory({ ...member(), userId: "other" }, id, extended, undefined, generate)).toEqual(extended);

  await testDb.db.update(conversation).set({ summaryAttemptAt: null }).where(eq(conversation.id, id));
  const next = vi.fn<(previous: string, delta: ModelMessage[]) => Promise<string>>(async () => "خلاصه جدید");
  const updated = await compactHistory(member(), id, [...turns(0, 12), current], undefined, next);
  expect(next.mock.calls[0].slice(0, 2)).toEqual(["خلاصه بدون اشاره به منبع", turns(4, 4)]);
  expect(updated[0].content).toContain(post);
});

it("limits concurrent attempts and falls back without repeated charges after failure", async () => {
  const { id } = await createConversation(member(), "bale");
  const original = [...turns(0, 8), current];
  const generate = vi.fn<() => Promise<string>>(async () => { throw new Error("offline"); });
  const run = () => compactHistory(member(), id, original, undefined, generate);
  const results = await Promise.all([run(), run()]);
  expect(results).toEqual([original, original]);
  expect(await run()).toEqual(original);
  expect(generate).toHaveBeenCalledTimes(1);
});

it("trims only old large tool outputs while preserving call pairs and active tool results", async () => {
  const exchange: ModelMessage[] = [
    { role: "assistant", content: [{ type: "tool-call", toolName: "channel_feed", toolCallId: "feed", input: {} }] },
    { role: "tool", content: [{ type: "tool-result", toolName: "channel_feed", toolCallId: "feed", output: { type: "text", value: "x".repeat(9000) } }] },
  ];
  const original = [current, ...exchange, ...turns(1, 4), current];
  const trimmed = await compactHistory(member(), "unused", original);
  expect(trimmed[1]).toEqual(original[1]);
  expect(JSON.stringify(trimmed[2])).not.toContain("x".repeat(9000));
  expect(JSON.stringify(original[2])).toContain("x".repeat(9000));
  const active = [...turns(1, 4), current, ...exchange];
  expect(await compactHistory(member(), "unused", active)).toEqual(active);
});
