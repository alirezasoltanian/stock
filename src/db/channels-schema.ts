import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";
import { chatMessage } from "./chat-schema";
import { instrument } from "./portfolio-schema";
import { proposal } from "./proposal-schema";

export const channelItemKind = pgEnum("channel_item_kind", ["signal_buy", "signal_sell", "analysis", "news", "noise"]);
export const channelContextMode = pgEnum("channel_context_mode", ["today", "since", "window", "all"]);
export const branchAllocationMode = pgEnum("branch_allocation_mode", ["percent_of_equity", "fixed_amount", "risk_based"]);
export const signalOutcomeStatus = pgEnum("signal_outcome_status", ["open", "hit_target", "hit_stop", "closed"]);
export type ChannelPickStance = "bullish" | "bearish";
export type ChannelPickOrigin = "auto" | "manual";

/** Private Bale or Telegram inbox channel/group/chat where the bot receives forwarded market messages. */
export const baleInboxChannel = pgTable(
  "bale_inbox_channel",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: ["bale", "telegram"] }).notNull().default("bale"),
    baleChatId: text("bale_chat_id").notNull(),
    title: text("title").notNull(),
    username: text("username"),
    active: boolean("active").notNull().default(true),
    linkedBy: text("linked_by").references(() => user.id, { onDelete: "set null" }),
    linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bale_inbox_channel_platform_chat_uidx").on(t.platform, t.baleChatId),
    index("bale_inbox_channel_org_idx").on(t.organizationId),
  ],
);

/** An analyst, person, or channel whose signals are tracked and scored. */
export const signalSource = pgTable(
  "signal_source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Stable key derived from Bale forward_from_chat.id / forward_from.id / @handle / manual slug. */
    externalKey: text("external_key").notNull(),
    name: text("name").notNull(),
    origin: text("origin", { enum: ["bale_channel", "bale_user", "telegram_copy", "manual"] }).notNull().default("bale_channel"),
    username: text("username"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("signal_source_org_key_uidx").on(t.organizationId, t.externalKey)],
);

/** One ingested message/media item from the Bale inbox channel or manual paste, with extracted signal metadata. */
export const channelItem = pgTable(
  "channel_item",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => signalSource.id, { onDelete: "set null" }),
    /** Deduplication key (e.g. forward chat+msg id, or content SHA-256). */
    dedupeKey: text("dedupe_key").notNull(),
    kind: channelItemKind("kind").notNull().default("analysis"),
    symbols: text("symbols").array().notNull().default(sql`'{}'::text[]`),
    primarySymbol: text("primary_symbol"),
    primaryInsCode: text("primary_ins_code").references(() => instrument.insCode, { onDelete: "set null" }),
    summary: text("summary").notNull(),
    rawText: text("raw_text").notNull().default(""),
    postUrl: text("post_url"),
    inboxUrl: text("inbox_url"),
    mediaFileKey: text("media_file_key"),
    mediaType: text("media_type"),
    entryPriceRial: bigint("entry_price_rial", { mode: "bigint" }),
    targetPriceRial: bigint("target_price_rial", { mode: "bigint" }),
    stopLossRial: bigint("stop_loss_rial", { mode: "bigint" }),
    outcomeStatus: signalOutcomeStatus("outcome_status").notNull().default("open"),
    outcomePriceRial: bigint("outcome_price_rial", { mode: "bigint" }),
    outcomeDate: date("outcome_date", { mode: "string" }),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("channel_item_org_dedupe_uidx").on(t.organizationId, t.dedupeKey),
    index("channel_item_org_pub_idx").on(t.organizationId, t.publishedAt),
    index("channel_item_org_source_idx").on(t.organizationId, t.sourceId),
    index("channel_item_open_ins_code_idx").on(t.primaryInsCode).where(sql`${t.outcomeStatus} = 'open'`),
    index("channel_item_media_created_idx").on(t.createdAt).where(sql`${t.mediaFileKey} is not null`),
  ],
);

/** One tracked stock/ETF recommendation or watchlist pick extracted from (or manually promoted on) a channel post. */
export const channelItemPick = pgTable(
  "channel_item_pick",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => channelItem.id, { onDelete: "cascade" }),
    symbol: text("symbol").notNull(),
    insCode: text("ins_code").references(() => instrument.insCode, { onDelete: "set null" }),
    stance: text("stance", { enum: ["bullish", "bearish"] }).notNull().default("bullish"),
    baselinePriceRial: bigint("baseline_price_rial", { mode: "bigint" }),
    origin: text("origin", { enum: ["auto", "manual"] }).notNull().default("auto"),
    active: boolean("active").notNull().default(true),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("channel_item_pick_item_symbol_uidx").on(t.itemId, t.symbol),
    index("channel_item_pick_org_item_idx").on(t.organizationId, t.itemId),
    index("channel_item_pick_ins_code_idx").on(t.insCode),
    check("channel_item_pick_stance_valid", sql`${t.stance} in ('bullish', 'bearish')`),
    check("channel_item_pick_origin_valid", sql`${t.origin} in ('auto', 'manual')`),
    check("channel_item_pick_baseline_positive", sql`${t.baselinePriceRial} is null or ${t.baselinePriceRial} > 0`),
  ],
);

export const channelCitation = pgTable("channel_citation", {
  messageId: text("message_id").notNull().references(() => chatMessage.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => channelItem.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("channel_citation_message_item").on(t.messageId, t.itemId),
  index("channel_citation_item").on(t.itemId),
]);

/** Per-workspace cursor controlling which channel feed messages enter the assistant's active context. */
export const channelContextCursor = pgTable("channel_context_cursor", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  mode: channelContextMode("mode").notNull().default("today"),
  cutAt: timestamp("cut_at", { withTimezone: true }),
  windowDays: integer("window_days").notNull().default(1),
  focusFilter: text("focus_filter"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Git-like What-If shadow portfolio branch forked from `main` (or a fresh virtual budget)
 * to test following an analyst/channel or alternate strategy without touching the real ledger.
 */
export const portfolioBranch = pgTable(
  "portfolio_branch",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    sourceId: uuid("source_id").references(() => signalSource.id, { onDelete: "set null" }),
    forkedOn: date("forked_on", { mode: "string" }).notNull(),
    /** Snapshot of main's positions & cash when forked (or empty holdings + custom virtual cash). */
    baseCashRial: bigint("base_cash_rial", { mode: "bigint" }).notNull().default(sql`0`),
    basePositions: jsonb("base_positions").notNull().default(sql`'[]'::jsonb`),
    allocationMode: branchAllocationMode("allocation_mode").notNull().default("percent_of_equity"),
    /** Percent (e.g. 10 for 10% equity or 2 for 2% risk) or fixed amount in rial depending on allocationMode. */
    allocationValue: bigint("allocation_value", { mode: "bigint" }).notNull().default(sql`10`),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("portfolio_branch_org_name_uidx").on(t.organizationId, t.name),
    check("portfolio_branch_alloc_positive", sql`${t.allocationValue} > 0`),
  ],
);

/** One virtual buy/sell action applied on a shadow branch, optionally linked to a channel signal and/or merged main proposal. */
export const branchAction = pgTable(
  "branch_action",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => portfolioBranch.id, { onDelete: "cascade" }),
    channelItemId: uuid("channel_item_id").references(() => channelItem.id, { onDelete: "set null" }),
    mergedProposalId: uuid("merged_proposal_id").references(() => proposal.id, { onDelete: "set null" }),
    side: text("side", { enum: ["buy", "sell"] }).notNull(),
    insCode: text("ins_code").references(() => instrument.insCode, { onDelete: "restrict" }),
    symbol: text("symbol").notNull(),
    occurredOn: date("occurred_on", { mode: "string" }).notNull(),
    quantity: bigint("quantity", { mode: "bigint" }).notNull(),
    priceRial: bigint("price_rial", { mode: "bigint" }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("branch_action_branch_idx").on(t.branchId, t.occurredOn),
    index("branch_action_org_occurred_idx").on(t.organizationId, t.occurredOn),
    index("branch_action_channel_item_idx").on(t.channelItemId),
    check("branch_action_positive", sql`${t.quantity} > 0 and ${t.priceRial} > 0`),
  ],
);
