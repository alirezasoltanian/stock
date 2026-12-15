import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { organization, user } from "@/db/schema";
import { createTestDb } from "@/test/db";

import {
  decideMemory,
  deleteMemory,
  listMemories,
  loadActiveMemoryPrompt,
  saveMemory,
  suggestMemory,
} from "./service";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values([
    { id: "org", name: "o", slug: "o", createdAt: new Date() },
    { id: "other", name: "x", slug: "x", createdAt: new Date() },
  ]);
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
}, 60_000);
afterAll(() => ctx.close());

describe("agent long-term memory service", () => {
  it("activates explicit memories immediately and injects them into the prompt", async () => {
    const saved = await saveMemory(ws(), {
      content: "سهام خودرویی را برای نگهداری بلندمدت نمی‌خرم.",
      category: "strategy",
      source: "explicit",
    });
    expect(saved.status).toBe("active");
    expect(saved.source).toBe("explicit");

    // Deduplicates identical explicit saves
    const dup = await saveMemory(ws(), {
      content: "سهام خودرویی را برای نگهداری بلندمدت نمی‌خرم.",
      category: "strategy",
      source: "explicit",
    });
    expect(dup.id).toBe(saved.id);

    const prompt = await loadActiveMemoryPrompt(ws());
    expect(prompt).toContain("سهام خودرویی را برای نگهداری بلندمدت نمی‌خرم.");
  });

  it("keeps AI-suggested memories pending and excludes them from prompts until approved", async () => {
    const { memory, alreadyActive } = await suggestMemory(ws(), {
      content: "بیشتر به گزارش‌های فروش ماهانهٔ صنعت فلزات حساس است.",
      category: "preference",
      reason: "در گفتگو چند بار تأکید کرد فقط فروش ماهانهٔ فلزات را چک می‌کند.",
    });
    expect(alreadyActive).toBe(false);
    expect(memory.status).toBe("pending");

    const promptBefore = await loadActiveMemoryPrompt(ws());
    expect(promptBefore).not.toContain("صنعت فلزات");

    await decideMemory(ws(), memory.id, "approve");
    const promptAfter = await loadActiveMemoryPrompt(ws());
    expect(promptAfter).toContain("صنعت فلزات");
  });

  it("dismisses rejected suggestions and allows deleting active memories, isolated by workspace", async () => {
    const { memory } = await suggestMemory(ws(), {
      content: "فقط سهام کوچک معامله می‌کند.",
      category: "strategy",
      reason: "برداشت اشتباه",
    });
    await decideMemory(ws(), memory.id, "dismiss");
    expect(await loadActiveMemoryPrompt(ws())).not.toContain("سهام کوچک");

    await saveMemory({ ...ws(), organizationId: "other" }, { content: "حافظه فضای کاری دیگر", category: "fact", source: "manual" });
    expect(await loadActiveMemoryPrompt(ws())).not.toContain("فضای کاری دیگر");

    const active = await listMemories(ws(), "active");
    await deleteMemory(ws(), active[0].id);
    expect((await listMemories(ws(), "active")).some((m) => m.id === active[0].id)).toBe(false);
  });
});
