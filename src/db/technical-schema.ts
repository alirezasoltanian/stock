import { sql } from "drizzle-orm";
import { boolean, check, pgTable, text, uuid, jsonb, date, timestamp, integer, uniqueIndex, index } from "drizzle-orm/pg-core";
import { member } from "./auth-tables";
import { instrument } from "./portfolio-schema";
import type { Snapshot, WatchRule } from "@/lib/technical/support";

export const supportWatch = pgTable(
  "support_watch",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    insCode: text("ins_code")
      .notNull()
      .references(() => instrument.insCode),
    rule: jsonb("rule").$type<WatchRule>().notNull(),
    start: date("start").notNull(),
    lifecycle: text("lifecycle", { enum: ["active", "paused", "archived", "expired"] })
      .notNull()
      .default("active"),
    family: uuid("family").defaultRandom().notNull(),
    controlVersion: integer("control_version").notNull().default(1),
    revision: integer("revision").notNull().default(1),
    changeNote: text("change_note").notNull().default("ثبت اولیه"),
    validUntil: date("valid_until"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    latest: jsonb("latest").$type<Snapshot>(),
    issue: text("issue"),
    suspended: boolean("suspended").default(false).notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    succeededAt: timestamp("succeeded_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("scenario_revision").on(t.memberId, t.family, t.revision),
    index("scenario_scan").on(t.lifecycle, t.insCode),
    check("support_watch_lifecycle_check", sql`${t.lifecycle} in ('active','paused','archived','expired')`),
  ],
);
export const supportEvent = pgTable(
  "support_event",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    watchId: uuid("watch_id")
      .notNull()
      .references(() => supportWatch.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    message: text("message").notNull(),
    due: timestamp("due", { withTimezone: true }).defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    sent: timestamp("sent", { withTimezone: true }),
    revision: integer("revision").notNull().default(1),
    replaces: uuid("replaces"),
    payload: text("payload"),
    status: text("status").notNull().default("queued"),
    attemptId: uuid("attempt_id"),
    receipt: text("receipt"),
    analysisDue: timestamp("analysis_due", { withTimezone: true }),
    analysisAttempts: integer("analysis_attempts").notNull().default(0),
    analysisToken: uuid("analysis_token"),
  },
  (t) => [
    uniqueIndex("support_event_once").on(t.watchId, t.day, t.revision),
    index("support_event_due").on(t.due),
    index("watch_analysis_due").on(t.analysisDue),
  ],
);
export const supportRun = pgTable("support_run", {
  code: text("code").primaryKey(),
  slot: timestamp("slot", { withTimezone: true }).notNull(),
  attempts: integer("attempts").notNull().default(0),
  retryAt: timestamp("retry_at", { withTimezone: true }),
  completed: timestamp("completed", { withTimezone: true }),
});

export type WatchChange = {
  action: "create" | "replace" | "pause" | "resume" | "cancel";
  target?: string;
  control?: number;
  code: string;
  symbol: string;
  rule?: WatchRule;
  until?: string | null;
  reason: string;
};
export const watchProposal = pgTable(
  "watch_proposal",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<WatchChange>().notNull(),
    summary: text("summary").notNull(),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    appliedWatch: uuid("applied_watch").references(() => supportWatch.id, { onDelete: "cascade" }),
  },
  (t) => [
    index("watch_pending").on(t.memberId, t.status, t.expiresAt),
    index("watch_proposal_pending_expires_idx").on(t.expiresAt).where(sql`${t.status} = 'pending'`),
  ],
);
export const watchJournal = pgTable(
  "watch_journal",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    watchId: uuid("watch_id")
      .notNull()
      .references(() => supportWatch.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    author: text("author").notNull(),
    body: text("body").notNull(),
    evidence: text("evidence").notNull(),
    eventId: uuid("event_id")
      .unique()
      .references(() => supportEvent.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("watch_journal_revision").on(t.watchId, t.revision)],
);
