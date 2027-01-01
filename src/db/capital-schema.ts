import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";
import { brokerageAccount, instrument, ledgerEntry, portfolio } from "./portfolio-schema";

const rial = (name: string) => bigint(name, { mode: "bigint" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const capitalSourceKind = pgEnum("capital_source_kind", ["personal", "family", "goal", "other"]);

export const capitalSource = pgTable(
  "capital_source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    kind: capitalSourceKind("kind").notNull().default("personal"),
    note: text("note"),
    archived: boolean("archived").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("capital_source_org_idx").on(t.organizationId),
    uniqueIndex("capital_source_org_norm_unique").on(t.organizationId, t.normalizedName),
  ],
);

export const ledgerEntryAllocation = pgTable(
  "ledger_entry_allocation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    ledgerEntryId: uuid("ledger_entry_id")
      .notNull()
      .references(() => ledgerEntry.id, { onDelete: "cascade" }),
    capitalSourceId: uuid("capital_source_id")
      .notNull()
      .references(() => capitalSource.id, { onDelete: "restrict" }),
    quantity: bigint("quantity", { mode: "bigint" }),
    amountRial: rial("amount_rial"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("allocation_entry_source_unique").on(t.ledgerEntryId, t.capitalSourceId),
    index("allocation_org_source_idx").on(t.organizationId, t.capitalSourceId),
    check("allocation_quantity_positive", sql`${t.quantity} is null or ${t.quantity} > 0`),
    check("allocation_amount_positive", sql`${t.amountRial} is null or ${t.amountRial} > 0`),
    check("allocation_has_value", sql`${t.quantity} is not null or ${t.amountRial} is not null`),
  ],
);

export const sourceReallocation = pgTable(
  "source_reallocation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerageAccount.id, { onDelete: "restrict" }),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    occurredOn: date("occurred_on").notNull(),
    /** Null represents the implicit unallocated bucket. */
    fromSourceId: uuid("from_source_id").references(() => capitalSource.id, { onDelete: "restrict" }),
    /** Null represents the implicit unallocated bucket. */
    toSourceId: uuid("to_source_id").references(() => capitalSource.id, { onDelete: "restrict" }),
    insCode: text("ins_code").references(() => instrument.insCode, { onDelete: "restrict" }),
    quantity: bigint("quantity", { mode: "bigint" }),
    amountRial: rial("amount_rial"),
    reversesId: uuid("reverses_id"),
    note: text("note"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("reallocation_account_idx").on(t.accountId, t.occurredOn, t.seq),
    index("reallocation_org_idx").on(t.organizationId),
    uniqueIndex("reallocation_reversal_unique").on(t.reversesId),
    check("reallocation_distinct_sources", sql`${t.reversesId} is not null or ${t.fromSourceId} is distinct from ${t.toSourceId}`),
    check(
      "reallocation_payload",
      sql`${t.reversesId} is not null or ((${t.insCode} is not null and ${t.quantity} is not null and ${t.quantity} > 0 and ${t.amountRial} is null) or (${t.insCode} is null and ${t.quantity} is null and ${t.amountRial} is not null and ${t.amountRial} > 0))`,
    ),
  ],
);

export const fundPool = pgTable(
  "fund_pool",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    accountId: uuid("account_id").references(() => brokerageAccount.id, { onDelete: "restrict" }),
    portfolioId: uuid("portfolio_id").references(() => portfolio.id, { onDelete: "restrict" }),
    initialUnitPriceRial: rial("initial_unit_price_rial").notNull().default(sql`10000`),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("fund_pool_org_name_unique").on(t.organizationId, t.name),
    index("fund_pool_org_idx").on(t.organizationId),
    check("fund_pool_single_scope", sql`(${t.accountId} is not null) <> (${t.portfolioId} is not null)`),
    check("fund_pool_initial_nav_positive", sql`${t.initialUnitPriceRial} > 0`),
  ],
);

export const fundUnitKind = pgEnum("fund_unit_kind", ["subscription", "redemption", "reversal"]);

export const fundUnitEvent = pgTable(
  "fund_unit_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    fundPoolId: uuid("fund_pool_id")
      .notNull()
      .references(() => fundPool.id, { onDelete: "restrict" }),
    capitalSourceId: uuid("capital_source_id")
      .notNull()
      .references(() => capitalSource.id, { onDelete: "restrict" }),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    occurredOn: date("occurred_on").notNull(),
    kind: fundUnitKind("kind").notNull(),
    amountRial: rial("amount_rial"),
    navPerUnitRial: rial("nav_per_unit_rial"),
    units: numeric("units", { precision: 24, scale: 6 }),
    ledgerEntryId: uuid("ledger_entry_id").references(() => ledgerEntry.id, { onDelete: "set null" }),
    reversesEventId: uuid("reverses_event_id"),
    note: text("note"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("fund_unit_event_pool_idx").on(t.fundPoolId, t.occurredOn, t.seq),
    index("fund_unit_event_source_idx").on(t.organizationId, t.capitalSourceId),
    uniqueIndex("fund_unit_event_reversal_unique").on(t.reversesEventId),
    check("fund_unit_event_reversal_target", sql`(${t.kind} = 'reversal') = (${t.reversesEventId} is not null)`),
    check(
      "fund_unit_event_positive",
      sql`${t.kind} = 'reversal' or (${t.amountRial} is not null and ${t.amountRial} > 0 and ${t.navPerUnitRial} is not null and ${t.navPerUnitRial} > 0 and ${t.units} is not null and ${t.units} > 0)`,
    ),
  ],
);
