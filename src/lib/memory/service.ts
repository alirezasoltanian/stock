import { and, desc, eq, inArray } from "drizzle-orm";

import { agentMemory } from "@/db/schema";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

export type MemoryCategory = "strategy" | "risk" | "preference" | "fact" | "watchlist";
export type MemoryStatus = "active" | "pending" | "dismissed";

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  strategy: "استراتژی",
  risk: "مدیریت ریسک",
  preference: "ترجیح شخصی",
  fact: "اطلاعات پایه",
  watchlist: "دیده‌بان و علایق",
};

const norm = (text: string) => normalizeFa(text).replace(/\s+/g, " ").trim();

export async function listMemories(ctx: WorkspaceCtx, status?: MemoryStatus) {
  const conditions = [eq(agentMemory.organizationId, ctx.organizationId)];
  if (status) conditions.push(eq(agentMemory.status, status));
  return ctx.db
    .select()
    .from(agentMemory)
    .where(and(...conditions))
    .orderBy(desc(agentMemory.updatedAt))
    .limit(100);
}

/** Saves an explicit ("remember this") or manual memory directly as active. */
export async function saveMemory(
  ctx: WorkspaceCtx,
  input: {
    content: string;
    category?: MemoryCategory;
    source: "explicit" | "manual";
  },
) {
  const cleaned = input.content.trim();
  if (!cleaned) throw new Error("متن حافظه خالی است.");
  const target = norm(cleaned);
  const existing = await ctx.db
    .select()
    .from(agentMemory)
    .where(and(eq(agentMemory.organizationId, ctx.organizationId), inArray(agentMemory.status, ["active", "pending"])));

  const match = existing.find((item) => norm(item.content) === target);
  const now = new Date();
  if (match) {
    if (match.status === "active") return match;
    const [promoted] = await ctx.db
      .update(agentMemory)
      .set({
        status: "active",
        category: input.category ?? match.category,
        decidedBy: ctx.userId,
        decidedAt: now,
        updatedAt: now,
      })
      .where(and(eq(agentMemory.id, match.id), eq(agentMemory.organizationId, ctx.organizationId)))
      .returning();
    return promoted;
  }

  const [row] = await ctx.db
    .insert(agentMemory)
    .values({
      organizationId: ctx.organizationId,
      category: input.category ?? "preference",
      status: "active",
      source: input.source,
      content: cleaned,
      createdBy: ctx.userId,
      decidedBy: ctx.userId,
      decidedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row;
}

/** Records an AI-detected insight as pending so it is never active without user approval. */
export async function suggestMemory(
  ctx: WorkspaceCtx,
  input: {
    content: string;
    category?: MemoryCategory;
    reason?: string;
  },
) {
  const cleaned = input.content.trim();
  if (!cleaned) throw new Error("متن پیشنهاد حافظه خالی است.");
  const target = norm(cleaned);
  const existing = await ctx.db
    .select()
    .from(agentMemory)
    .where(and(eq(agentMemory.organizationId, ctx.organizationId), inArray(agentMemory.status, ["active", "pending"])));

  const match = existing.find((item) => norm(item.content) === target);
  if (match) {
    return { memory: match, alreadyActive: match.status === "active" };
  }

  const [row] = await ctx.db
    .insert(agentMemory)
    .values({
      organizationId: ctx.organizationId,
      category: input.category ?? "preference",
      status: "pending",
      source: "suggested",
      content: cleaned,
      reason: input.reason?.trim() || null,
      createdBy: ctx.userId,
    })
    .returning();
  return { memory: row, alreadyActive: false };
}

export async function decideMemory(ctx: WorkspaceCtx, id: string, decision: "approve" | "dismiss") {
  const now = new Date();
  const [row] = await ctx.db
    .update(agentMemory)
    .set({
      status: decision === "approve" ? "active" : "dismissed",
      decidedBy: ctx.userId,
      decidedAt: now,
      updatedAt: now,
    })
    .where(and(eq(agentMemory.id, id), eq(agentMemory.organizationId, ctx.organizationId)))
    .returning();
  if (!row) throw new Error("مورد حافظه پیدا نشد.");
  return row;
}

export async function deleteMemory(ctx: WorkspaceCtx, id: string) {
  const [row] = await ctx.db
    .delete(agentMemory)
    .where(and(eq(agentMemory.id, id), eq(agentMemory.organizationId, ctx.organizationId)))
    .returning({ id: agentMemory.id });
  if (!row) throw new Error("مورد حافظه پیدا نشد.");
}

/** Formats only confirmed active memories for injection into the assistant's system instructions. */
export async function loadActiveMemoryPrompt(ctx: WorkspaceCtx, limit = 30) {
  const rows = await ctx.db
    .select({ category: agentMemory.category, content: agentMemory.content })
    .from(agentMemory)
    .where(and(eq(agentMemory.organizationId, ctx.organizationId), eq(agentMemory.status, "active")))
    .orderBy(desc(agentMemory.updatedAt))
    .limit(limit);
  if (rows.length === 0) return "";
  const lines = rows.map((row) => `- [${MEMORY_CATEGORY_LABELS[row.category]}] ${row.content}`);
  return `حافظهٔ تأییدشدهٔ عضو (ترجیحات و نکات ماندگار):\n${lines.join("\n")}`;
}
