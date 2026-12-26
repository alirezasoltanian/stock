import { pgTable, text, uuid, jsonb, date, timestamp, integer, uniqueIndex, index } from "drizzle-orm/pg-core";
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
    latest: jsonb("latest").$type<Snapshot>(),
    issue: text("issue"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("support_watch_owner_symbol").on(t.memberId, t.insCode)],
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
  },
  (t) => [uniqueIndex("support_event_once").on(t.watchId, t.day), index("support_event_due").on(t.due)],
);
