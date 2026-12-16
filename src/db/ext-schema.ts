import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";

export const skillContextMode = pgEnum("skill_context_mode", ["inline", "fork"]);
export const mcpTransport = pgEnum("mcp_transport", ["http", "sse"]);
export const mcpToolPolicy = pgEnum("mcp_tool_policy", ["allow", "disabled"]);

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
