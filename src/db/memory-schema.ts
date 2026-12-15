import { index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";

export const memoryCategory = pgEnum("memory_category", ["strategy", "risk", "preference", "fact", "watchlist"]);
export const memoryStatus = pgEnum("memory_status", ["active", "pending", "dismissed"]);
export const memorySource = pgEnum("memory_source", ["explicit", "suggested", "manual"]);

/**
 * Long-term workspace memory for the assistant.
 * Explicit user requests ("remember this") and UI additions become active immediately;
 * AI-detected insights start as pending and are never injected into prompts until approved.
 */
export const agentMemory = pgTable(
  "agent_memory",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    category: memoryCategory("category").notNull().default("preference"),
    status: memoryStatus("status").notNull().default("pending"),
    source: memorySource("source").notNull().default("manual"),
    content: text("content").notNull(),
    reason: text("reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_memory_org_status_idx").on(t.organizationId, t.status, t.updatedAt)],
);
