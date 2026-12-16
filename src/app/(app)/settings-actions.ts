"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import {
  createConnector,
  deleteConnector,
  discoverConnectorTools,
  toggleConnector,
  updateConnectorPolicy,
  type McpToolPolicyKind,
} from "@/lib/connectors/service";
import {
  deleteSkill,
  importSkillMarkdown,
  installSkillPresets,
  toggleSkill,
  upsertSkill,
} from "@/lib/skills/service";

export type SettingsActionResult = { ok: true; count?: number } | { ok: false; error: string };

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof ForbiddenError) return { ok: false, error: error.message };
  if (error instanceof z.ZodError) return { ok: false, error: "ورودی‌ها کامل یا درست نیستند." };
  console.error("[settings action]", error);
  return { ok: false, error: (error as Error).message || "کار انجام نشد." };
}

const skillSchema = z.object({
  name: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{1,48}$/),
  description: z.string().trim().min(3).max(300),
  body: z.string().trim().min(5),
  allowedTools: z.string().optional(),
  modelRole: z.enum(["", "agent", "vision", "light"]).optional(),
  argumentHint: z.string().optional(),
  contextMode: z.enum(["inline", "fork"]).default("inline"),
  disableModelInvocation: z.boolean().default(false),
});

export async function upsertSkillAction(input: z.input<typeof skillSchema>): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ skill: ["write"] });
    const data = skillSchema.parse(input);
    const allowedTools = (data.allowedTools ?? "")
      .split(/[،,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    await upsertSkill(ctx, {
      name: data.name,
      description: data.description,
      body: data.body,
      allowedTools,
      modelRole: data.modelRole || null,
      argumentHint: data.argumentHint?.trim() || null,
      contextMode: data.contextMode,
      disableModelInvocation: data.disableModelInvocation,
    });
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function importSkillAction(input: { markdown: string }): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ skill: ["write"] });
    await importSkillMarkdown(ctx, z.string().min(10).parse(input.markdown));
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function installSkillPresetsAction(): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ skill: ["write"] });
    const count = await installSkillPresets(ctx);
    revalidatePath("/settings");
    return { ok: true, count };
  } catch (error) {
    return failure(error);
  }
}

export async function toggleSkillAction(input: { id: string; enabled: boolean }): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ skill: ["write"] });
    await toggleSkill(ctx, z.uuid().parse(input.id), input.enabled);
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteSkillAction(input: { id: string }): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ skill: ["write"] });
    await deleteSkill(ctx, z.uuid().parse(input.id));
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const connectorSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().min(2).max(32),
  transport: z.enum(["http", "sse"]),
  url: z.string().trim().min(8),
  headersText: z.string().optional(),
  defaultPolicy: z.enum(["allow", "disabled"]).default("allow"),
});

function parseHeadersText(raw: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of (raw ?? "").split("\n")) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key && val) headers[key] = val;
  }
  return headers;
}

export async function createConnectorAction(input: z.input<typeof connectorSchema>): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ connector: ["write"] });
    const data = connectorSchema.parse(input);
    await createConnector(ctx, {
      name: data.name,
      slug: data.slug,
      transport: data.transport,
      url: data.url,
      headers: parseHeadersText(data.headersText),
      defaultPolicy: data.defaultPolicy,
    });
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function testConnectorAction(input: { id: string }): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ connector: ["write"] });
    const tools = await discoverConnectorTools(ctx, z.uuid().parse(input.id));
    revalidatePath("/settings");
    return { ok: true, count: tools.length };
  } catch (error) {
    revalidatePath("/settings");
    return failure(error);
  }
}

export async function toggleConnectorAction(input: { id: string; enabled: boolean }): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ connector: ["write"] });
    await toggleConnector(ctx, z.uuid().parse(input.id), input.enabled);
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function updateConnectorPolicyAction(input: {
  id: string;
  toolName: string;
  policy: McpToolPolicyKind;
}): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ connector: ["write"] });
    await updateConnectorPolicy(ctx, z.uuid().parse(input.id), {
      toolPolicies: { [z.string().min(1).parse(input.toolName)]: z.enum(["allow", "disabled"]).parse(input.policy) },
    });
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteConnectorAction(input: { id: string }): Promise<SettingsActionResult> {
  try {
    const { ctx } = await workspaceCtx({ connector: ["write"] });
    await deleteConnector(ctx, z.uuid().parse(input.id));
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
