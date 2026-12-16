import { date, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";
import { conversation } from "./chat-schema";
import { decisionJournal } from "./journal-schema";

/** A linked Bale account for a workspace member. Only linked accounts can interact with the bot. */
export const baleLink = pgTable(
  "bale_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    baleUserId: text("bale_user_id").notNull().unique(),
    baleChatId: text("bale_chat_id").notNull(),
    baleUsername: text("bale_username"),
    activeConversationId: uuid("active_conversation_id").references(() => conversation.id, { onDelete: "set null" }),
    linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bale_link_org_user_uidx").on(t.organizationId, t.userId),
    index("bale_link_org_idx").on(t.organizationId),
  ],
);

/** Short-lived one-time code created in the web app to bind a Bale user to a workspace member. */
export const baleLinkCode = pgTable(
  "bale_link_code",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("bale_link_code_user_idx").on(t.organizationId, t.userId)],
);

/** Tracks Codal disclosures already seen/alerted per workspace so each report notifies at most once. */
export const codalAlert = pgTable(
  "codal_alert",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    symbol: text("symbol").notNull(),
    tracingNo: text("tracing_no").notNull(),
    title: text("title").notNull(),
    publishDateTime: text("publish_date_time").notNull(),
    url: text("url").notNull(),
    notifiedAt: timestamp("notified_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("codal_alert_org_tracing_uidx").on(t.organizationId, t.tracingNo)],
);

/** Prevents duplicate daily Bale reminders for the same journal decision on the same Tehran date. */
export const baleReminderSent = pgTable(
  "bale_reminder_sent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => decisionJournal.id, { onDelete: "cascade" }),
    remindedOn: date("reminded_on", { mode: "string" }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("bale_reminder_decision_date_uidx").on(t.decisionId, t.remindedOn)],
);
