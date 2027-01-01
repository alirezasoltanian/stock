import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";

export const skillContextMode = pgEnum("skill_context_mode", ["inline", "fork"]);
export const mcpTransport = pgEnum("mcp_transport", ["http", "sse"]);
export const mcpToolPolicy = pgEnum("mcp_tool_policy", ["allow", "disabled"]);
export const mcpAccessScope = pgEnum("mcp_access_scope", ["read", "propose"]);

/**
 * Versioned Agent Skill stored in Postgres using the SKILL.md frontmatter standard (ADR 0009).
 * Skills carry instructions and allowed-tools only — never executable server scripts.
 */
export const agentSkill = pgTable(
  "agent_skill",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull(),
    body: text("body").notNull(),
    version: integer("version").notNull().default(1),
    disableModelInvocation: boolean("disable_model_invocation").notNull().default(false),
    userInvocable: boolean("user_invocable").notNull().default(true),
    allowedTools: text("allowed_tools").array().notNull().default(sql`'{}'::text[]`),
    modelRole: text("model_role", { enum: ["agent", "vision", "light"] }),
    argumentHint: text("argument_hint"),
    contextMode: skillContextMode("context_mode").notNull().default("inline"),
    enabled: boolean("enabled").notNull().default(true),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("agent_skill_org_name_uidx").on(t.organizationId, t.name),
    index("agent_skill_org_enabled_idx").on(t.organizationId, t.enabled),
  ],
);

/**
 * Workspace-scoped external MCP server connector (simstudioai/sim pattern + @ai-sdk/mcp).
 * Auth headers/tokens are encrypted at rest with AES-256-GCM via ENCRYPTION_KEY.
 */
export const mcpConnector = pgTable(
  "mcp_connector",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    transport: mcpTransport("transport").notNull().default("http"),
    url: text("url").notNull(),
    /** AES-256-GCM ciphertext of JSON Record<string, string> headers; null when no auth headers. */
    encryptedHeaders: text("encrypted_headers"),
    enabled: boolean("enabled").notNull().default(true),
    defaultPolicy: mcpToolPolicy("default_policy").notNull().default("allow"),
    /** Cached tool catalog discovered via live connection test. */
    discoveredTools: jsonb("discovered_tools").notNull().default(sql`'[]'::jsonb`),
    /** Per-tool override map: { [toolName]: "allow" | "disabled" }. */
    toolPolicies: jsonb("tool_policies").notNull().default(sql`'{}'::jsonb`),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("mcp_connector_org_slug_uidx").on(t.organizationId, t.slug),
    index("mcp_connector_org_enabled_idx").on(t.organizationId, t.enabled),
  ],
);

/**
 * Workspace-scoped personal access tokens for connecting external MCP clients
 * (ChatGPT Desktop, Codex, Claude Desktop, Cursor) to this app's Streamable HTTP `/api/mcp` endpoint.
 * Raw tokens are shown once on creation; only the SHA-256 hex digest is stored.
 */
export const mcpAccessToken = pgTable(
  "mcp_access_token",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** First visible prefix of the token (e.g. `stk_mcp_ab12cd`) for display in Settings. */
    tokenPrefix: text("token_prefix").notNull(),
    /** SHA-256 hex digest of the raw Bearer token. */
    tokenHash: text("token_hash").notNull(),
    scope: mcpAccessScope("scope").notNull().default("propose"),
    /** Whether enabled external workspace MCP connectors (e.g. codal-mcp) are also bridged via `/api/mcp`. */
    includeConnectors: boolean("include_connectors").notNull().default(true),
    enabled: boolean("enabled").notNull().default(true),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("mcp_access_token_hash_uidx").on(t.tokenHash),
    index("mcp_access_token_org_enabled_idx").on(t.organizationId, t.enabled),
  ],
);

/**
 * Workspace-scoped AI chat provider & model profiles.
 * When a profile is active, in-app chat resolves models from it; otherwise falls back to `.env` defaults.
 * Optional API keys are encrypted at rest with AES-256-GCM.
 */
export const aiProviderProfile = pgTable(
  "ai_provider_profile",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** When true, routes through server's LLM_GATEWAY_URL + LLM_GATEWAY_API_KEY and overrides only model names. */
    useServerGateway: boolean("use_server_gateway").notNull().default(false),
    /** Custom OpenAI-compatible base URL (used when useServerGateway is false). */
    baseUrl: text("base_url"),
    /** AES-256-GCM ciphertext of JSON `{ apiKey: string }`; null when using server gateway key. */
    encryptedApiKey: text("encrypted_api_key"),
    agentModel: text("agent_model").notNull(),
    visionModel: text("vision_model"),
    lightModel: text("light_model"),
    isActive: boolean("is_active").notNull().default(false),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_provider_profile_org_active_idx").on(t.organizationId, t.isActive),
    uniqueIndex("ai_provider_profile_one_active_uidx").on(t.organizationId).where(sql`${t.isActive} = true`),
  ],
);
