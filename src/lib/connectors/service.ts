import { createMCPClient } from "@ai-sdk/mcp";
import type { Tool } from "ai";
import { and, asc, eq } from "drizzle-orm";

import { mcpConnector } from "@/db/schema";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

import { decryptJson, encryptJson } from "./crypto";

export type McpTransportKind = "http" | "sse";
export type McpToolPolicyKind = "allow" | "disabled";

export type DiscoveredToolInfo = {
  name: string;
  description: string;
};

export type ConnectorView = {
  id: string;
  name: string;
  slug: string;
  transport: McpTransportKind;
  url: string;
  hasHeaders: boolean;
  enabled: boolean;
  defaultPolicy: McpToolPolicyKind;
  discoveredTools: DiscoveredToolInfo[];
  toolPolicies: Record<string, McpToolPolicyKind>;
  lastCheckedAt: Date | null;
  lastError: string | null;
};

export type ConnectorPreset = {
  name: string;
  slug: string;
  transport: McpTransportKind;
  url: string;
  description: string;
};

export const MCP_CONNECTOR_PRESETS: ConnectorPreset[] = [
  {
    name: "بورس ایران (iran-bourse-mcp)",
    slug: "iran_bourse",
    transport: "http",
    url: "http://iran-bourse-mcp:8000/mcp",
    description: "۴۷ ابزار فقط‌خواندنی TSETMC و کدال (تابلوخوانی، حقیقی/حقوقی، فیلتر بازار و کدال) از msmahdinejad/iran-bourse-mcp",
  },
  {
    name: "کدال تخصصی (codal-mcp)",
    slug: "codal_mcp",
    transport: "http",
    url: "http://codal-mcp:8000/mcp",
    description: "خواندن جداول صورت‌های مالی، گزارش ماهانه، EPS و مصوبات مجمع از sepehr071/codal-mcp",
  },
  {
    name: "بازارچه MCP فارسی (mcpfarsi.ir)",
    slug: "mcpfarsi",
    transport: "http",
    url: "https://mcpfarsi.ir/mcp",
    description: "روتر میزبانی‌شدهٔ سرورهای MCP ایرانی روی HTTP/SSE (در صورت نیاز توکن Authorization را در هدرها بگذارید)",
  },
];

export type McpClientLike = {
  tools(): Promise<Record<string, Tool>>;
  close(): Promise<void>;
};

export type McpClientFactory = (config: {
  transport: McpTransportKind;
  url: string;
  headers?: Record<string, string>;
}) => Promise<McpClientLike>;

const defaultClientFactory: McpClientFactory = async ({ transport, url, headers }) => {
  const client = await createMCPClient({
    transport: { type: transport, url, ...(headers && Object.keys(headers).length ? { headers } : {}) },
  });
  return {
    tools: async () => (await client.tools()) as unknown as Record<string, Tool>,
    close: () => client.close(),
  };
};

const BLOCKED_HOSTS = new Set(["169.254.169.254", "metadata.google.internal", "metadata.goog", "0.0.0.0"]);

export function validateConnectorUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("آدرس سرور MCP نامعتبر است.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("فقط آدرس‌های http و https برای سرور MCP مجاز هستند.");
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host) || host.startsWith("169.254.")) {
    throw new Error("این آدرس برای اتصال MCP مجاز نیست.");
  }
  return parsed.toString();
}

function normalizeSlug(raw: string) {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!slug || slug.length > 32) throw new Error("شناسهٔ کانکتور باید حروف انگلیسی و عدد (حداکثر ۳۲ کاراکتر) باشد.");
  return slug;
}

function toView(row: typeof mcpConnector.$inferSelect): ConnectorView {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    transport: row.transport,
    url: row.url,
    hasHeaders: Boolean(row.encryptedHeaders),
    enabled: row.enabled,
    defaultPolicy: row.defaultPolicy,
    discoveredTools: Array.isArray(row.discoveredTools) ? (row.discoveredTools as DiscoveredToolInfo[]) : [],
    toolPolicies: (row.toolPolicies && typeof row.toolPolicies === "object" ? row.toolPolicies : {}) as Record<string, McpToolPolicyKind>,
    lastCheckedAt: row.lastCheckedAt,
    lastError: row.lastError,
  };
}

export async function listConnectors(ctx: WorkspaceCtx): Promise<ConnectorView[]> {
  const rows = await ctx.db
    .select()
    .from(mcpConnector)
    .where(eq(mcpConnector.organizationId, ctx.organizationId))
    .orderBy(asc(mcpConnector.createdAt));
  return rows.map(toView);
}

export async function createConnector(
  ctx: WorkspaceCtx,
  input: {
    name: string;
    slug: string;
    transport: McpTransportKind;
    url: string;
    headers?: Record<string, string>;
    defaultPolicy?: McpToolPolicyKind;
  },
) {
  const url = validateConnectorUrl(input.url);
  const slug = normalizeSlug(input.slug);
  const cleanedHeaders = Object.fromEntries(
    Object.entries(input.headers ?? {})
      .map(([k, v]) => [k.trim(), v.trim()] as const)
      .filter(([k, v]) => k.length > 0 && v.length > 0),
  );
  const encryptedHeaders = Object.keys(cleanedHeaders).length > 0 ? encryptJson(cleanedHeaders) : null;

  const [row] = await ctx.db
    .insert(mcpConnector)
    .values({
      organizationId: ctx.organizationId,
      name: input.name.trim(),
      slug,
      transport: input.transport,
      url,
      encryptedHeaders,
      enabled: true,
      defaultPolicy: input.defaultPolicy ?? "allow",
      createdBy: ctx.userId,
    })
    .returning();
  return toView(row);
}

export async function toggleConnector(ctx: WorkspaceCtx, id: string, enabled: boolean) {
  const [row] = await ctx.db
    .update(mcpConnector)
    .set({ enabled, updatedAt: new Date() })
    .where(and(eq(mcpConnector.id, id), eq(mcpConnector.organizationId, ctx.organizationId)))
    .returning({ id: mcpConnector.id });
  if (!row) throw new Error("کانکتور پیدا نشد.");
}

export async function updateConnectorPolicy(
  ctx: WorkspaceCtx,
  id: string,
  patch: { defaultPolicy?: McpToolPolicyKind; toolPolicies?: Record<string, McpToolPolicyKind> },
) {
  const [existing] = await ctx.db
    .select()
    .from(mcpConnector)
    .where(and(eq(mcpConnector.id, id), eq(mcpConnector.organizationId, ctx.organizationId)));
  if (!existing) throw new Error("کانکتور پیدا نشد.");

  const mergedPolicies = {
    ...((existing.toolPolicies ?? {}) as Record<string, McpToolPolicyKind>),
    ...patch.toolPolicies,
  };

  await ctx.db
    .update(mcpConnector)
    .set({
      ...(patch.defaultPolicy ? { defaultPolicy: patch.defaultPolicy } : {}),
      toolPolicies: mergedPolicies,
      updatedAt: new Date(),
    })
    .where(and(eq(mcpConnector.id, id), eq(mcpConnector.organizationId, ctx.organizationId)));
}

export async function deleteConnector(ctx: WorkspaceCtx, id: string) {
  const [row] = await ctx.db
    .delete(mcpConnector)
    .where(and(eq(mcpConnector.id, id), eq(mcpConnector.organizationId, ctx.organizationId)))
    .returning({ id: mcpConnector.id });
  if (!row) throw new Error("کانکتور پیدا نشد.");
}

/** Connects to a registered MCP server, caches its tool catalog, and closes the client cleanly. */
export async function discoverConnectorTools(
  ctx: WorkspaceCtx,
  id: string,
  clientFactory: McpClientFactory = defaultClientFactory,
): Promise<DiscoveredToolInfo[]> {
  const [row] = await ctx.db
    .select()
    .from(mcpConnector)
    .where(and(eq(mcpConnector.id, id), eq(mcpConnector.organizationId, ctx.organizationId)));
  if (!row) throw new Error("کانکتور پیدا نشد.");

  const headers = row.encryptedHeaders ? decryptJson<Record<string, string>>(row.encryptedHeaders) : undefined;
  const now = new Date();
  let client: McpClientLike | null = null;
  try {
    client = await clientFactory({ transport: row.transport, url: row.url, headers });
    const rawTools = await client.tools();
    const discovered: DiscoveredToolInfo[] = Object.entries(rawTools).map(([name, t]) => ({
      name,
      description: typeof t.description === "string" ? t.description : "",
    }));
    await ctx.db
      .update(mcpConnector)
      .set({ discoveredTools: discovered, lastCheckedAt: now, lastError: null, updatedAt: now })
      .where(eq(mcpConnector.id, row.id));
    return discovered;
  } catch (error) {
    const message = (error as Error).message || "اتصال به سرور MCP برقرار نشد.";
    await ctx.db
      .update(mcpConnector)
      .set({ lastCheckedAt: now, lastError: message, updatedAt: now })
      .where(eq(mcpConnector.id, row.id));
    throw error;
  } finally {
    if (client) await client.close().catch(() => {});
  }
}

/**
 * Loads all allowed tools from every enabled workspace MCP connector, namespaced as `mcp_<slug>_<tool>`
 * and marked `deferLoading: true` so large servers (e.g. 47 tools) are discovered on demand via tool_search.
 */
export async function loadWorkspaceMcpTools(
  ctx: WorkspaceCtx,
  clientFactory: McpClientFactory = defaultClientFactory,
): Promise<{ tools: Record<string, Tool>; close: () => Promise<void> }> {
  const rows = await ctx.db
    .select()
    .from(mcpConnector)
    .where(and(eq(mcpConnector.organizationId, ctx.organizationId), eq(mcpConnector.enabled, true)));

  const tools: Record<string, Tool> = {};
  const clients: McpClientLike[] = [];

  for (const row of rows) {
    try {
      const headers = row.encryptedHeaders ? decryptJson<Record<string, string>>(row.encryptedHeaders) : undefined;
      const client = await clientFactory({ transport: row.transport, url: row.url, headers });
      clients.push(client);
      const remoteTools = await client.tools();
      const policies = (row.toolPolicies ?? {}) as Record<string, McpToolPolicyKind>;
      for (const [toolName, remoteTool] of Object.entries(remoteTools)) {
        const effective = policies[toolName] ?? row.defaultPolicy;
        if (effective !== "allow") continue;
        const namespaced = `mcp_${row.slug}_${toolName}`;
        tools[namespaced] = {
          ...remoteTool,
          description: `[${row.name}] ${remoteTool.description ?? toolName}`,
          deferLoading: true,
        } as Tool;
      }
    } catch (error) {
      console.warn(`[mcp] connector ${row.slug} unavailable:`, (error as Error).message);
    }
  }

  return {
    tools,
    close: async () => {
      await Promise.allSettled(clients.map((c) => c.close()));
    },
  };
}
