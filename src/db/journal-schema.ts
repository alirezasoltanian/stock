import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";
import { brokerageAccount, instrument, ledgerEntry } from "./portfolio-schema";
import { proposal } from "./proposal-schema";

export const decisionAction = pgEnum("decision_action", ["buy", "sell", "hold", "pass"]);
export const decisionHorizon = pgEnum("decision_horizon", ["scalp", "swing", "position", "long_term"]);
export const emotionalState = pgEnum("emotional_state", ["calm", "fomo", "anxious", "revenge", "overconfident", "bored"]);
export const qualityRating = pgEnum("quality_rating", ["good", "bad"]);
export const ruleAdherence = pgEnum("rule_adherence", ["followed", "partial", "broken"]);

export const personalRuleKind = pgEnum("personal_rule_kind", [
  "max_position_weight_pct",
  "max_sector_weight_pct",
  "min_cash_reserve_pct",
  "min_risk_reward",
  "max_trade_risk_pct",
  "require_stop_loss",
  "max_trades_per_day",
  "checklist",
]);
export const ruleSeverity = pgEnum("rule_severity", ["warn", "hard"]);

/**
 * Pre-trade investment thesis and post-trade review (GLOSSARY: ژورنال تصمیم).
 * Pre-decision fields stay immutable after creation so hindsight bias cannot rewrite them;
 * post-trade review fields are filled in separately.
 */
export const decisionJournal = pgTable(
  "decision_journal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").references(() => brokerageAccount.id, { onDelete: "set null" }),
    insCode: text("ins_code").references(() => instrument.insCode, { onDelete: "restrict" }),
    symbol: text("symbol").notNull(),
    ledgerEntryId: uuid("ledger_entry_id").references(() => ledgerEntry.id, { onDelete: "set null" }),
    proposalId: uuid("proposal_id").references(() => proposal.id, { onDelete: "set null" }),

    action: decisionAction("action").notNull(),
    decidedOn: date("decided_on", { mode: "string" }).notNull(),
    horizon: decisionHorizon("horizon").notNull().default("swing"),
    /** Falsifiable reason why this decision makes sense now. */
    thesis: text("thesis").notNull(),
    /** Market or fundamental condition that proves the thesis wrong before stop-loss. */
    invalidation: text("invalidation"),
    /** Assuming this trade fails badly, the most likely cause. */
    preMortem: text("pre_mortem"),

    entryPriceRial: bigint("entry_price_rial", { mode: "bigint" }),
    stopLossRial: bigint("stop_loss_rial", { mode: "bigint" }),
    targetPriceRial: bigint("target_price_rial", { mode: "bigint" }),
    quantity: bigint("quantity", { mode: "bigint" }),

    confidence: integer("confidence").notNull().default(3),
    emotionalState: emotionalState("emotional_state").notNull().default("calm"),
    /** Cognitive bias tags flagged at decision time (e.g. fomo, anchoring, confirmation_bias). */
    biases: text("biases").array().notNull().default(sql`'{}'::text[]`),
    strategyTags: text("strategy_tags").array().notNull().default(sql`'{}'::text[]`),
    /** Deterministic personal rule evaluation snapshot captured at decision time. */
    ruleChecksSnapshot: jsonb("rule_checks_snapshot").notNull().default(sql`'[]'::jsonb`),

    reviewOn: date("review_on", { mode: "string" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    exitPriceRial: bigint("exit_price_rial", { mode: "bigint" }),
    processQuality: qualityRating("process_quality"),
    outcomeQuality: qualityRating("outcome_quality"),
    ruleAdherence: ruleAdherence("rule_adherence"),
    lesson: text("lesson"),

    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("decision_journal_org_date_idx").on(t.organizationId, t.decidedOn),
    index("decision_journal_org_review_idx").on(t.organizationId, t.reviewOn),
    check("decision_confidence_range", sql`${t.confidence} between 1 and 5`),
    check("decision_prices_positive", sql`(${t.entryPriceRial} is null or ${t.entryPriceRial} > 0) and (${t.stopLossRial} is null or ${t.stopLossRial} > 0) and (${t.targetPriceRial} is null or ${t.targetPriceRial} > 0)`),
    check("decision_quantity_positive", sql`${t.quantity} is null or ${t.quantity} > 0`),
    check("decision_review_consistent", sql`(${t.reviewedAt} is null) = (${t.processQuality} is null and ${t.outcomeQuality} is null)`),
  ],
);

/** Personal risk and behavioral rules checked deterministically before trade proposals. */
export const personalRule = pgTable(
  "personal_rule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: personalRuleKind("kind").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    severity: ruleSeverity("severity").notNull().default("warn"),
    /** Kind-specific threshold parameters, e.g. { maxPercent: 20 } or { minRatio: 2 }. */
    params: jsonb("params").notNull().default(sql`'{}'::jsonb`),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("personal_rule_org_active_idx").on(t.organizationId, t.active)],
);
