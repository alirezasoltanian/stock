import { pgTable, text, date, integer, timestamp, jsonb, primaryKey, boolean } from "drizzle-orm/pg-core";
import type { MarketBar } from "@/lib/market/technical-bars";
import { instrument } from "./portfolio-schema";
export const marketBar = pgTable(
  "market_bar",
  {
    insCode: text("ins_code")
      .notNull()
      .references(() => instrument.insCode),
    timeframe: text("timeframe").notNull().default("1D"),
    day: date("day").notNull(),
    revision: integer("revision").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    source: text("source").notNull().default("TSETMC"),
    data: jsonb("data").$type<MarketBar>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.insCode, t.timeframe, t.day, t.revision] })],
);
export const marketBarSync = pgTable("market_bar_sync", {
  insCode: text("ins_code")
    .primaryKey()
    .references(() => instrument.insCode),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  issue: text("issue"),
  lastDay: date("last_day"),
  complete: boolean("complete").notNull().default(false),
  evaluationPending: boolean("evaluation_pending").notNull().default(false),
});
