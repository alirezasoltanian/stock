import { and, asc, desc, eq } from "drizzle-orm";

import { agentSkill } from "@/db/schema";
import type { ModelRole } from "@/lib/ai/models";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

import { BUILTIN_SKILL_PRESETS, parseSkillMarkdown, type SkillContextMode, type SkillDefinition } from "./format";

export type SkillRecord = SkillDefinition & {
  id: string;
  version: number;
  enabled: boolean;
  updatedAt: Date;
};

function toRecord(row: typeof agentSkill.$inferSelect): SkillRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    body: row.body,
    version: row.version,
    disableModelInvocation: row.disableModelInvocation,
    userInvocable: row.userInvocable,
    allowedTools: row.allowedTools ?? [],
    modelRole: (row.modelRole as ModelRole | null) ?? null,
    argumentHint: row.argumentHint,
    contextMode: row.contextMode,
    enabled: row.enabled,
    updatedAt: row.updatedAt,
  };
}

export async function listSkills(ctx: WorkspaceCtx): Promise<SkillRecord[]> {
  const rows = await ctx.db
    .select()
    .from(agentSkill)
    .where(eq(agentSkill.organizationId, ctx.organizationId))
    .orderBy(desc(agentSkill.enabled), asc(agentSkill.name));
  return rows.map(toRecord);
}

export async function getSkillByName(ctx: WorkspaceCtx, name: string): Promise<SkillRecord | null> {
  const [row] = await ctx.db
    .select()
    .from(agentSkill)
    .where(and(eq(agentSkill.organizationId, ctx.organizationId), eq(agentSkill.name, name.trim().toLowerCase())));
  return row ? toRecord(row) : null;
}

export async function upsertSkill(
  ctx: WorkspaceCtx,
  input: {
    name: string;
    description: string;
    body: string;
    disableModelInvocation?: boolean;
    userInvocable?: boolean;
    allowedTools?: string[];
    modelRole?: ModelRole | null;
    argumentHint?: string | null;
    contextMode?: SkillContextMode;
  },
): Promise<SkillRecord> {
  const name = input.name.trim().toLowerCase();
  const existing = await getSkillByName(ctx, name);
  const now = new Date();
  if (existing) {
    const [updated] = await ctx.db
      .update(agentSkill)
      .set({
        description: input.description.trim(),
        body: input.body.trim(),
        version: existing.version + 1,
        disableModelInvocation: input.disableModelInvocation ?? false,
        userInvocable: input.userInvocable ?? true,
        allowedTools: input.allowedTools ?? [],
        modelRole: input.modelRole ?? null,
        argumentHint: input.argumentHint ?? null,
        contextMode: input.contextMode ?? "inline",
        updatedAt: now,
      })
      .where(and(eq(agentSkill.id, existing.id), eq(agentSkill.organizationId, ctx.organizationId)))
      .returning();
    return toRecord(updated);
  }

  const [created] = await ctx.db
    .insert(agentSkill)
    .values({
      organizationId: ctx.organizationId,
      name,
      description: input.description.trim(),
      body: input.body.trim(),
      version: 1,
      disableModelInvocation: input.disableModelInvocation ?? false,
      userInvocable: input.userInvocable ?? true,
      allowedTools: input.allowedTools ?? [],
      modelRole: input.modelRole ?? null,
      argumentHint: input.argumentHint ?? null,
      contextMode: input.contextMode ?? "inline",
      enabled: true,
      createdBy: ctx.userId,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return toRecord(created);
}

export async function importSkillMarkdown(ctx: WorkspaceCtx, rawMarkdown: string): Promise<SkillRecord> {
  const parsed = parseSkillMarkdown(rawMarkdown);
  return upsertSkill(ctx, parsed);
}

export async function toggleSkill(ctx: WorkspaceCtx, id: string, enabled: boolean) {
  const [row] = await ctx.db
    .update(agentSkill)
    .set({ enabled, updatedAt: new Date() })
    .where(and(eq(agentSkill.id, id), eq(agentSkill.organizationId, ctx.organizationId)))
    .returning({ id: agentSkill.id });
  if (!row) throw new Error("اسکیل پیدا نشد.");
}

export async function deleteSkill(ctx: WorkspaceCtx, id: string) {
  const [row] = await ctx.db
    .delete(agentSkill)
    .where(and(eq(agentSkill.id, id), eq(agentSkill.organizationId, ctx.organizationId)))
    .returning({ id: agentSkill.id });
  if (!row) throw new Error("اسکیل پیدا نشد.");
}

export async function installSkillPresets(ctx: WorkspaceCtx): Promise<number> {
  const existing = await listSkills(ctx);
  const names = new Set(existing.map((s) => s.name));
  const missing = BUILTIN_SKILL_PRESETS.filter((preset) => !names.has(preset.name));
  for (const preset of missing) {
    await upsertSkill(ctx, preset);
  }
  return missing.length;
}

/** Compact skill index injected into system instructions so the assistant calls load_skill on demand. */
export async function buildSkillIndexPrompt(ctx: WorkspaceCtx): Promise<string> {
  const skills = (await listSkills(ctx)).filter((s) => s.enabled && !s.disableModelInvocation);
  if (skills.length === 0) return "";
  const lines = skills.map(
    (s) => `- ${s.name} (${s.contextMode === "fork" ? "اجرای مستقل fork" : "inline"}): ${s.description}`,
  );
  return `اسکیل‌های فعال (وقتی مرتبط بود با ابزار load_skill بارگذاری کن):\n${lines.join("\n")}`;
}
