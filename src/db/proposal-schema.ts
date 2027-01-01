import { sql } from "drizzle-orm";
import { bigint, check, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { organization, user } from "./auth-tables";
import { brokerageAccount, instrument, ledgerEntry } from "./portfolio-schema";

/**
 * A change prepared by an import or by the agent, waiting for a member to approve it (ADR 0002).
 * Only deterministic code applies an approved proposal.
 */
export const proposalStatus = pgEnum("proposal_status", ["pending", "applied", "rejected", "expired", "failed"]);
export const proposalKind = pgEnum("proposal_kind", ["opening_import", "trade_import", "cash_move", "transfer"]);

export const proposal = pgTable(
  "proposal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    kind: proposalKind("kind").notNull(),
    status: proposalStatus("status").notNull().default("pending"),
    /** Short human summary shown in lists and notifications. */
    title: text("title").notNull(),
    /** Kind-specific data, validated with zod when read. */
    payload: jsonb("payload").notNull(),
    /** Where it came from: the uploaded file's storage key, or a conversation. */
    sourceFileKey: text("source_file_key"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Why applying failed, when status is failed. */
    error: text("error"),
  },
  (t) => [
    index("proposal_org_status_idx").on(t.organizationId, t.status),
    index("proposal_pending_expires_idx").on(t.expiresAt).where(sql`${t.status} = 'pending'`),
    check("proposal_decided", sql`(${t.status} = 'pending') = (${t.decidedAt} is null)`),
  ],
);

export const entitlementKind = pgEnum("entitlement_kind", ["bonus_shares", "rights"]);
export const entitlementStatus = pgEnum("entitlement_status", ["pending", "credited", "dismissed"]);

/** Bonus shares or rights that belong to a holder but have not reached the account yet. */
export const entitlement = pgTable(
  "entitlement",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerageAccount.id, { onDelete: "restrict" }),
    kind: entitlementKind("kind").notNull(),
    /** The company whose capital increase created it. */
    insCode: text("ins_code")
      .notNull()
      .references(() => instrument.insCode, { onDelete: "restrict" }),
    quantity: bigint("quantity", { mode: "bigint" }).notNull(),
    status: entitlementStatus("status").notNull().default("pending"),
    note: text("note"),
    proposalId: uuid("proposal_id").references(() => proposal.id, { onDelete: "set null" }),
    /** The ledger entry recorded when it was credited. */
    ledgerEntryId: uuid("ledger_entry_id").references(() => ledgerEntry.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("entitlement_account_idx").on(t.accountId, t.status),
    check("entitlement_quantity_positive", sql`${t.quantity} > 0`),
  ],
);
