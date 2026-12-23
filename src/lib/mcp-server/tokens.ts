import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";

import { mcpAccessToken, member } from "@/db/schema";
import { roleCan, type WorkspaceRole } from "@/lib/auth/permissions";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

export const MCP_TOKEN_PREFIX = "stk_mcp_";

export type McpAccessScope = "read" | "propose";

export type McpAccessTokenView = {
  id: string;
  name: string;
  tokenPrefix: string;
  scope: McpAccessScope;
  includeConnectors: boolean;
  enabled: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
};

export type AuthenticatedMcpClient = {
  ctx: WorkspaceCtx;
  tokenId: string;
  tokenName: string;
  scope: McpAccessScope;
  includeConnectors: boolean;
  role: WorkspaceRole;
};

export function hashMcpToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function toView(row: typeof mcpAccessToken.$inferSelect): McpAccessTokenView {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    scope: row.scope,
    includeConnectors: row.includeConnectors,
    enabled: row.enabled,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  };
}

export async function listMcpAccessTokens(ctx: WorkspaceCtx): Promise<McpAccessTokenView[]> {
  const rows = await ctx.db
    .select()
    .from(mcpAccessToken)
    .where(eq(mcpAccessToken.organizationId, ctx.organizationId))
    .orderBy(desc(mcpAccessToken.enabled), desc(mcpAccessToken.createdAt));
  return rows.map(toView);
}

export async function createMcpAccessToken(
  ctx: WorkspaceCtx,
  input: {
    name: string;
    scope?: McpAccessScope;
    includeConnectors?: boolean;
  },
): Promise<{ token: string; record: McpAccessTokenView }> {
  if (!ctx.userId) {
    throw new Error("شناسهٔ کاربر برای ساخت توکن MCP مشخص نیست.");
  }
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    throw new Error("نام توکن باید بین ۲ تا ۸۰ کاراکتر باشد.");
  }

  const rawToken = `${MCP_TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenHash = hashMcpToken(rawToken);

  const [created] = await ctx.db
    .insert(mcpAccessToken)
    .values({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      name,
      tokenPrefix,
      tokenHash,
      scope: input.scope ?? "propose",
      includeConnectors: input.includeConnectors ?? true,
      enabled: true,
    })
    .returning();

  return { token: rawToken, record: toView(created) };
}

export async function updateMcpAccessToken(
  ctx: WorkspaceCtx,
  id: string,
  patch: {
    enabled?: boolean;
    scope?: McpAccessScope;
    includeConnectors?: boolean;
  },
): Promise<McpAccessTokenView> {
  const updates: Partial<typeof mcpAccessToken.$inferInsert> = {};
  if (typeof patch.enabled === "boolean") updates.enabled = patch.enabled;
  if (patch.scope === "read" || patch.scope === "propose") updates.scope = patch.scope;
  if (typeof patch.includeConnectors === "boolean") updates.includeConnectors = patch.includeConnectors;

  const [updated] = await ctx.db
    .update(mcpAccessToken)
    .set(updates)
    .where(and(eq(mcpAccessToken.id, id), eq(mcpAccessToken.organizationId, ctx.organizationId)))
    .returning();

  if (!updated) throw new Error("توکن MCP پیدا نشد.");
  return toView(updated);
}

export async function deleteMcpAccessToken(ctx: WorkspaceCtx, id: string): Promise<void> {
  await ctx.db
    .delete(mcpAccessToken)
    .where(and(eq(mcpAccessToken.id, id), eq(mcpAccessToken.organizationId, ctx.organizationId)));
}

function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.trim().match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token.startsWith(MCP_TOKEN_PREFIX) || token.length < MCP_TOKEN_PREFIX.length + 16) {
    return null;
  }
  return token;
}

function toWorkspaceRole(raw: string): WorkspaceRole {
  if (raw === "owner" || raw === "editor" || raw === "viewer") return raw;
  return "viewer";
}

/**
 * Authenticates an incoming Streamable HTTP MCP request by Bearer token.
 * Verifies the token is active, the owner is still a member of the workspace,
 * and clamps `propose` scope to `read` if the member no longer holds write permission.
 */
export async function authenticateMcpBearerToken(
  db: WorkspaceCtx["db"],
  authorizationHeader: string | null,
): Promise<AuthenticatedMcpClient | null> {
  const rawToken = extractBearerToken(authorizationHeader);
  if (!rawToken) return null;

  const tokenHash = hashMcpToken(rawToken);
  const [row] = await db
    .select({
      id: mcpAccessToken.id,
      organizationId: mcpAccessToken.organizationId,
      userId: mcpAccessToken.userId,
      name: mcpAccessToken.name,
      scope: mcpAccessToken.scope,
      includeConnectors: mcpAccessToken.includeConnectors,
      enabled: mcpAccessToken.enabled,
      memberRole: member.role,
    })
    .from(mcpAccessToken)
    .innerJoin(
      member,
      and(eq(member.organizationId, mcpAccessToken.organizationId), eq(member.userId, mcpAccessToken.userId)),
    )
    .where(eq(mcpAccessToken.tokenHash, tokenHash))
    .limit(1);

  if (!row || !row.enabled) return null;

  const role = toWorkspaceRole(row.memberRole);
  if (!roleCan(role, { portfolio: ["read"] })) return null;

  const canPropose = roleCan(role, { portfolio: ["write"] });
  const effectiveScope: McpAccessScope = row.scope === "propose" && canPropose ? "propose" : "read";

  await db
    .update(mcpAccessToken)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpAccessToken.id, row.id))
    .catch(() => {});

  return {
    ctx: { db, organizationId: row.organizationId, userId: row.userId },
    tokenId: row.id,
    tokenName: row.name,
    scope: effectiveScope,
    includeConnectors: row.includeConnectors,
    role,
  };
}
