import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";

/** Where a message came from; the agent replies only to the same channel (see GLOSSARY: کانال مبدأ). */
export const channel = pgEnum("channel", ["web", "bale"]);

export const conversation = pgTable(
  "conversation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title"),
    // Only the model input uses this checkpoint. The original transcript stays in chat_message.
    summary: jsonb("summary").$type<{ count: number; digest: string; text: string }>(),
    summaryAttemptAt: timestamp("summary_attempt_at", { withTimezone: true }),
    originChannel: channel("origin_channel").notNull().default("web"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("conversation_user_idx").on(t.organizationId, t.userId, t.updatedAt)],
);

/** One AI SDK UIMessage per row, keyed by the message's own id so saving is an upsert. */
export const chatMessage = pgTable(
  "chat_message",
  {
    id: text("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "system"] }).notNull(),
    parts: jsonb("parts").notNull(),
    metadata: jsonb("metadata"),
    channel: channel("channel").notNull().default("web"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chat_message_conversation_idx").on(t.conversationId, t.createdAt)],
);
