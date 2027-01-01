import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";

const rial = (name: string) => bigint(name, { mode: "bigint" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------- Holders, brokers, accounts, portfolios (workspace data) ----------

export const holder = pgTable(
  "holder",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Optional link to a member who may later see only this holder's accounts. */
    memberUserId: text("member_user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("holder_org_idx").on(t.organizationId)],
);

export const broker = pgTable(
  "broker",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("broker_org_name_unique").on(t.organizationId, t.name)],
);

export const brokerageAccount = pgTable(
  "brokerage_account",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    holderId: uuid("holder_id")
      .notNull()
      .references(() => holder.id, { onDelete: "restrict" }),
    brokerId: uuid("broker_id")
      .notNull()
      .references(() => broker.id, { onDelete: "restrict" }),
    label: text("label"),
    createdAt: createdAt(),
  },
  (t) => [
    index("account_org_idx").on(t.organizationId),
    uniqueIndex("account_holder_broker_unique").on(t.holderId, t.brokerId),
  ],
);

export const portfolio = pgTable(
  "portfolio",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("portfolio_org_name_unique").on(t.organizationId, t.name)],
);

export const portfolioAccount = pgTable(
  "portfolio_account",
  {
    portfolioId: uuid("portfolio_id")
      .notNull()
      .references(() => portfolio.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerageAccount.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.portfolioId, t.accountId] })],
);

// ---------- Market reference data (shared across workspaces) ----------

export const instrumentKind = pgEnum("instrument_kind", [
  "stock",
  "right",
  "etf_equity",
  "etf_mixed",
  "etf_fixed_income",
  "etf_commodity",
  "option",
  "bond",
  "crypto",
  "other",
]);
export const markets = ["tse", "ifb", "ime", "irenex", "crypto"] as const;
const marketColumn = () => text("market", { enum: markets }).notNull();
const marketCheck = (column: unknown) => sql`${column} in ('tse', 'ifb', 'ime', 'irenex', 'crypto')`;

export const instrument = pgTable(
  "instrument",
  {
    /** TSETMC insCode, kept as text because it does not fit in a JS number. */
    insCode: text("ins_code").primaryKey(),
    symbol: text("symbol").notNull(),
    name: text("name").notNull(),
    isin: text("isin"),
    market: marketColumn(),
    kind: instrumentKind("kind").notNull(),
    /** TSETMC board group (cgrValCot), e.g. N1, H1. */
    boardCode: text("board_code"),
    sectorName: text("sector_name"),
    underlyingInsCode: text("underlying_ins_code"),
    strikeRial: rial("strike_rial"),
    expiresOn: date("expires_on"),
    contractSize: integer("contract_size"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("instrument_symbol_idx").on(t.symbol), check("instrument_market_valid", marketCheck(t.market))],
);

export const priceDaily = pgTable(
  "price_daily",
  {
    insCode: text("ins_code")
      .notNull()
      .references(() => instrument.insCode, { onDelete: "cascade" }),
    tradeDate: date("trade_date").notNull(),
    closeRial: rial("close_rial").notNull(),
    lastRial: rial("last_rial").notNull(),
    yesterdayRial: rial("yesterday_rial").notNull(),
    /** False when our own checks could not confirm the number (see ADR 0003). */
    verified: integer("verified").notNull().default(1),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.insCode, t.tradeDate] })],
);

export const indexDaily = pgTable(
  "index_daily",
  {
    indexCode: text("index_code").notNull(),
    tradeDate: date("trade_date").notNull(),
    value: numeric("value", { precision: 20, scale: 2 }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.indexCode, t.tradeDate] })],
);

export const fxDaily = pgTable(
  "fx_daily",
  {
    pair: text("pair").notNull(),
    rateDate: date("rate_date").notNull(),
    rateRial: rial("rate_rial").notNull(),
    source: text("source").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.pair, t.rateDate] })],
);

// ---------- Fees ----------

export const tradeSide = pgEnum("trade_side", ["buy", "sell"]);

export const feeRate = pgTable(
  "fee_rate",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    market: marketColumn(),
    kind: instrumentKind("kind").notNull(),
    side: tradeSide("side").notNull(),
    /** broker, exchange, depository, technology, regulator, tax */
    component: text("component").notNull(),
    /** Decimal fraction of trade value, e.g. 0.00304. */
    rate: numeric("rate", { precision: 12, scale: 8 }).notNull(),
    capRial: rial("cap_rial"),
    effectiveFrom: date("effective_from").notNull(),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("fee_rate_unique").on(t.market, t.kind, t.side, t.component, t.effectiveFrom),
    check("fee_rate_market_valid", marketCheck(t.market)),
  ],
);

// ---------- Ledger (append-only, ADR 0001) ----------

export const ledgerKind = pgEnum("ledger_kind", [
  "opening_position",
  "opening_cash",
  "buy",
  "sell",
  "deposit",
  "withdrawal",
  "dividend",
  "bonus_issue",
  "transfer_out",
  "transfer_in",
  "reversal",
]);

export const ledgerSource = pgEnum("ledger_source", ["manual", "screenshot", "proposal", "system"]);

export const ledgerEntry = pgTable(
  "ledger_entry",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerageAccount.id, { onDelete: "restrict" }),
    /** Insertion order; entries on the same date apply in this order. */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    kind: ledgerKind("kind").notNull(),
    occurredOn: date("occurred_on").notNull(),
    insCode: text("ins_code").references(() => instrument.insCode, { onDelete: "restrict" }),
    quantity: bigint("quantity", { mode: "bigint" }),
    priceRial: rial("price_rial"),
    /** Cash amount for deposits, withdrawals, dividends, opening cash, cash transfers, or exact cost on opening/transfer_in positions. */
    amountRial: rial("amount_rial"),
    feeRial: rial("fee_rial").notNull().default(sql`0`),
    taxRial: rial("tax_rial").notNull().default(sql`0`),
    reversesEntryId: uuid("reverses_entry_id"),
    transferGroupId: uuid("transfer_group_id"),
    strategyTags: text("strategy_tags").array().notNull().default(sql`'{}'::text[]`),
    note: text("note"),
    source: ledgerSource("source").notNull().default("manual"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ledger_account_idx").on(t.accountId, t.occurredOn, t.seq),
    index("ledger_org_idx").on(t.organizationId),
    index("ledger_transfer_group_idx").on(t.transferGroupId),
    index("ledger_entry_ins_code_idx").on(t.insCode),
    index("ledger_entry_created_by_idx").on(t.createdBy),
    uniqueIndex("ledger_reversal_unique").on(t.reversesEntryId),
    check("ledger_quantity_positive", sql`${t.quantity} is null or ${t.quantity} > 0`),
    check("ledger_amounts_non_negative", sql`coalesce(${t.priceRial}, 0) >= 0 and coalesce(${t.amountRial}, 0) >= 0 and ${t.feeRial} >= 0 and ${t.taxRial} >= 0`),
    check("ledger_reversal_target", sql`(${t.kind} = 'reversal') = (${t.reversesEntryId} is not null)`),
  ],
);
