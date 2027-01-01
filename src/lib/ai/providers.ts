import { and, desc, eq } from "drizzle-orm";

import { aiProviderProfile, organization } from "@/db/schema";
import type { AiProviderRuntimeConfig } from "@/lib/ai/models";
import { decryptJson, encryptJson } from "@/lib/connectors/crypto";
import { readAiEnv } from "@/lib/env";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

export type AiProviderProfileView = {
  id: string;
  name: string;
  useServerGateway: boolean;
  baseUrl: string | null;
  hasApiKey: boolean;
  agentModel: string;
  visionModel: string | null;
  lightModel: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type DefaultAiSummary = {
  baseUrl: string;
  agentModel: string;
  visionModel: string;
  lightModel: string;
};

export type AiProviderPreset = {
  id: string;
  name: string;
  description: string;
  useServerGateway: boolean;
  baseUrl: string;
  agentModel: string;
  visionModel: string;
};

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: "gateway-frontier",
    name: "گیت‌وی سرور (مدل دلخواه)",
    description: "استفاده از کلید و آدرس گیت‌وی فعلی سرور با نام مدل فرانتیر دلخواه (بدون نیاز به کلید جدید)",
    useServerGateway: true,
    baseUrl: "",
    agentModel: "avalai/gpt-5",
    visionModel: "",
  },
  {
    id: "avalai-direct",
    name: "AvalAI (کلید شخصی)",
    description: "اتصال مستقیم به AvalAI با کلید شخصی برای دسترسی به مدل‌های GPT، Claude و Gemini از سرور ایران",
    useServerGateway: false,
    baseUrl: "https://api.avalai.ir/v1",
    agentModel: "gpt-5",
    visionModel: "gemini-2.5-flash",
  },
  {
    id: "openrouter",
    name: "OpenRouter (کلید شخصی)",
    description: "دسترسی یکپارچه به جدیدترین مدل‌های فرانتیر با کلید شخصی OpenRouter (سازگار با OpenAI API)",
    useServerGateway: false,
    baseUrl: "https://openrouter.ai/api/v1",
    agentModel: "openai/gpt-5",
    visionModel: "google/gemini-2.5-flash",
  },
];

const BLOCKED_HOSTS = new Set(["169.254.169.254", "metadata.google.internal", "metadata.goog", "0.0.0.0"]);

export function validateProviderBaseUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("آدرس Base URL ارائه‌دهنده نامعتبر است.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("فقط آدرس‌های http و https برای ارائه‌دهنده مجاز هستند.");
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host) || host.startsWith("169.254.")) {
    throw new Error("این آدرس برای ارائه‌دهنده مجاز نیست.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function toView(row: typeof aiProviderProfile.$inferSelect): AiProviderProfileView {
  return {
    id: row.id,
    name: row.name,
    useServerGateway: row.useServerGateway,
    baseUrl: row.baseUrl,
    hasApiKey: Boolean(row.encryptedApiKey),
    agentModel: row.agentModel,
    visionModel: row.visionModel,
    lightModel: row.lightModel,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function getDefaultAiSummary(): DefaultAiSummary {
  try {
    const env = readAiEnv();
    return {
      baseUrl: env.baseURL,
      agentModel: env.models.agent,
      visionModel: env.models.vision,
      lightModel: env.models.light,
    };
  } catch {
    return {
      baseUrl: process.env.LLM_GATEWAY_URL || "https://gateway.solop.ir/v1",
      agentModel: process.env.MODEL_AGENT || "avalai/claude-sonnet-5",
      visionModel: process.env.MODEL_VISION || "avalai/gemini-3.6-flash",
      lightModel: process.env.MODEL_LIGHT || "avalai/gemini-3.1-flash-lite",
    };
  }
}

export async function listAiProviderProfiles(ctx: WorkspaceCtx): Promise<AiProviderProfileView[]> {
  const rows = await ctx.db
    .select()
    .from(aiProviderProfile)
    .where(eq(aiProviderProfile.organizationId, ctx.organizationId))
    .orderBy(desc(aiProviderProfile.isActive), desc(aiProviderProfile.updatedAt));
  return rows.map(toView);
}

export async function createAiProviderProfile(
  ctx: WorkspaceCtx,
  input: {
    name: string;
    useServerGateway: boolean;
    baseUrl?: string;
    apiKey?: string;
    agentModel: string;
    visionModel?: string;
    lightModel?: string;
    activate?: boolean;
  },
): Promise<AiProviderProfileView> {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    throw new Error("نام پروفایل باید بین ۲ تا ۸۰ کاراکتر باشد.");
  }
  const agentModel = input.agentModel.trim();
  if (!agentModel || agentModel.length > 120) {
    throw new Error("نام مدل اصلی دستیار را وارد کنید.");
  }

  let baseUrl: string | null = null;
  let encryptedApiKey: string | null = null;

  if (!input.useServerGateway) {
    baseUrl = validateProviderBaseUrl(input.baseUrl ?? "");
    const apiKey = input.apiKey?.trim() ?? "";
    if (!apiKey) {
      throw new Error("برای ارائه‌دهندهٔ بیرونی وارد کردن کلید API الزامی است.");
    }
    encryptedApiKey = encryptJson({ apiKey });
  }

  const visionModel = input.visionModel?.trim() || null;
  const lightModel = input.lightModel?.trim() || null;

  const created = await ctx.db.transaction(async (tx) => {
    if (input.activate) {
      await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, ctx.organizationId)).for("update");
      await tx
        .update(aiProviderProfile)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(aiProviderProfile.organizationId, ctx.organizationId));
    }

    const [row] = await tx
      .insert(aiProviderProfile)
      .values({
        organizationId: ctx.organizationId,
        name,
        useServerGateway: input.useServerGateway,
        baseUrl,
        encryptedApiKey,
        agentModel,
        visionModel,
        lightModel,
        isActive: Boolean(input.activate),
        createdBy: ctx.userId ?? null,
      })
      .returning();

    return row;
  });

  return toView(created);
}

/** Activates one workspace profile, or passes `null` to revert to the server `.env` gateway default. */
export async function activateAiProviderProfile(ctx: WorkspaceCtx, id: string | null): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, ctx.organizationId)).for("update");
    await tx
      .update(aiProviderProfile)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(aiProviderProfile.organizationId, ctx.organizationId));

    if (id !== null) {
      const [updated] = await tx
        .update(aiProviderProfile)
        .set({ isActive: true, updatedAt: new Date() })
        .where(and(eq(aiProviderProfile.id, id), eq(aiProviderProfile.organizationId, ctx.organizationId)))
        .returning({ id: aiProviderProfile.id });
      if (!updated) throw new Error("پروفایل ارائه‌دهنده پیدا نشد.");
    }
  });
}

export async function deleteAiProviderProfile(ctx: WorkspaceCtx, id: string): Promise<void> {
  await ctx.db
    .delete(aiProviderProfile)
    .where(and(eq(aiProviderProfile.id, id), eq(aiProviderProfile.organizationId, ctx.organizationId)));
}

function resolveProfileRuntime(row: typeof aiProviderProfile.$inferSelect): AiProviderRuntimeConfig {
  if (row.useServerGateway) {
    const env = readAiEnv();
    return {
      name: `workspace-${row.id.slice(0, 8)}`,
      baseURL: env.baseURL,
      apiKey: env.apiKey,
      models: {
        agent: row.agentModel,
        vision: row.visionModel || env.models.vision,
        light: row.lightModel || env.models.light,
      },
    };
  }

  if (!row.baseUrl || !row.encryptedApiKey) {
    throw new Error("پیکربندی کلید یا آدرس پروفایل ناقص است.");
  }
  const { apiKey } = decryptJson<{ apiKey: string }>(row.encryptedApiKey);
  return {
    name: `workspace-${row.id.slice(0, 8)}`,
    baseURL: row.baseUrl,
    apiKey,
    models: {
      agent: row.agentModel,
      vision: row.visionModel || row.agentModel,
      light: row.lightModel || row.agentModel,
    },
  };
}

/** Resolves the workspace's active AI provider runtime config, or null when using `.env` defaults. */
export async function resolveActiveAiConfig(ctx: WorkspaceCtx): Promise<AiProviderRuntimeConfig | null> {
  const [row] = await ctx.db
    .select()
    .from(aiProviderProfile)
    .where(and(eq(aiProviderProfile.organizationId, ctx.organizationId), eq(aiProviderProfile.isActive, true)))
    .limit(1);

  if (!row) return null;
  return resolveProfileRuntime(row);
}

/** Tests connectivity to a saved AI provider profile via OpenAI-compatible `GET /models`. */
export async function testAiProviderProfile(
  ctx: WorkspaceCtx,
  id: string,
): Promise<{ count: number }> {
  const [row] = await ctx.db
    .select()
    .from(aiProviderProfile)
    .where(and(eq(aiProviderProfile.id, id), eq(aiProviderProfile.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) throw new Error("پروفایل ارائه‌دهنده پیدا نشد.");

  const runtime = resolveProfileRuntime(row);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${runtime.baseURL}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${runtime.apiKey}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`پاسخ ناموفق از ارائه‌دهنده (HTTP ${res.status}).`);
    }
    const body = (await res.json().catch(() => null)) as { data?: unknown[] } | null;
    const count = Array.isArray(body?.data) ? body.data.length : 0;
    return { count };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("پاسخ ارائه‌دهنده بیش از ۱۰ ثانیه طول کشید.", { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
