import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { brokerageAccount, decisionJournal, instrument, ledgerEntry, personalRule, proposal } from "@/db/schema";
import { tehranDate } from "@/lib/dates";
import type { MarketSources } from "@/lib/market/sources";
import { portfolioValuation } from "@/lib/portfolio/overview";
import { listAccounts, loadEntries, type WorkspaceCtx } from "@/lib/portfolio/service";

import {
  summarizeJournal,
  type DecisionAction,
  type QualityRating,
  type RuleAdherence,
} from "./metrics";
import {
  RULE_PRESETS,
  evaluatePersonalRules,
  type PersonalRuleKind,
  type PersonalRuleRecord,
  type PortfolioSnapshot,
  type RuleEvaluation,
  type RuleSeverity,
  type TradeCandidate,
} from "./rules-engine";

export async function listPersonalRules(ctx: WorkspaceCtx): Promise<PersonalRuleRecord[]> {
  const rows = await ctx.db
    .select()
    .from(personalRule)
    .where(eq(personalRule.organizationId, ctx.organizationId))
    .orderBy(desc(personalRule.active), asc(personalRule.createdAt));

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    description: row.description,
    severity: row.severity,
    params: (row.params ?? {}) as Record<string, unknown>,
    active: row.active,
  }));
}

export async function createPersonalRule(
  ctx: WorkspaceCtx,
  input: {
    kind: PersonalRuleKind;
    title: string;
    description?: string;
    severity?: RuleSeverity;
    params?: Record<string, unknown>;
  },
) {
  const [row] = await ctx.db
    .insert(personalRule)
    .values({
      organizationId: ctx.organizationId,
      kind: input.kind,
      title: input.title.trim(),
      description: (input.description ?? "").trim(),
      severity: input.severity ?? "warn",
      params: input.params ?? {},
      active: true,
      createdBy: ctx.userId,
    })
    .returning();
  return row;
}

/** Installs standard Iran-bourse & risk-management presets without duplicating existing ones. */
export async function installRulePresets(ctx: WorkspaceCtx) {
  const existing = await listPersonalRules(ctx);
  const keys = new Set(existing.map((rule) => `${rule.kind}::${rule.title}`));
  const missing = RULE_PRESETS.filter((preset) => !keys.has(`${preset.kind}::${preset.title}`));
  if (missing.length === 0) return 0;
  await ctx.db.insert(personalRule).values(
    missing.map((preset) => ({
      organizationId: ctx.organizationId,
      kind: preset.kind,
      title: preset.title,
      description: preset.description,
      severity: preset.severity,
      params: preset.params,
      active: true,
      createdBy: ctx.userId,
    })),
  );
  return missing.length;
}

export async function togglePersonalRule(ctx: WorkspaceCtx, id: string, active: boolean) {
  const [row] = await ctx.db
    .update(personalRule)
    .set({ active, updatedAt: new Date() })
    .where(and(eq(personalRule.id, id), eq(personalRule.organizationId, ctx.organizationId)))
    .returning({ id: personalRule.id });
  if (!row) throw new Error("قاعده پیدا نشد.");
}

export async function deletePersonalRule(ctx: WorkspaceCtx, id: string) {
  const [row] = await ctx.db
    .delete(personalRule)
    .where(and(eq(personalRule.id, id), eq(personalRule.organizationId, ctx.organizationId)))
    .returning({ id: personalRule.id });
  if (!row) throw new Error("قاعده پیدا نشد.");
}

/** Builds a portfolio snapshot with sector weights and today's non-reversed trade count. */
export async function buildPortfolioRuleSnapshot(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  now = new Date(),
): Promise<PortfolioSnapshot> {
  const today = tehranDate(now);
  const accounts = await listAccounts(ctx);
  const accountIds = accounts.map((a) => a.id);
  if (accountIds.length === 0) {
    return { netWorthRial: 0n, cashRial: 0n, holdings: [], tradesToday: 0 };
  }

  const [overview, entries] = await Promise.all([
    portfolioValuation(ctx, sources, accountIds, now),
    loadEntries(ctx, accountIds),
  ]);

  const reversed = new Set(entries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
  const tradesToday = entries.filter(
    (entry) =>
      entry.occurredOn === today &&
      (entry.kind === "buy" || entry.kind === "sell") &&
      !reversed.has(entry.id),
  ).length;

  const insCodes = overview.rows.map((row) => row.insCode);
  const sectorRows = insCodes.length
    ? await ctx.db
        .select({ insCode: instrument.insCode, sectorName: instrument.sectorName })
        .from(instrument)
        .where(inArray(instrument.insCode, insCodes))
    : [];
  const sectorBy = new Map(sectorRows.map((row) => [row.insCode, row.sectorName]));

  return {
    netWorthRial: overview.totals.netWorthRial,
    cashRial: overview.totals.cashRial,
    holdings: overview.rows.map((row) => ({
      insCode: row.insCode,
      symbol: row.symbol,
      sectorName: sectorBy.get(row.insCode) ?? null,
      valueRial: row.marketValueRial ?? row.costRial,
    })),
    tradesToday,
  };
}

export async function checkRulesForTrade(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  candidate: TradeCandidate,
  now = new Date(),
): Promise<{ evaluations: RuleEvaluation[]; snapshot: PortfolioSnapshot }> {
  const [rules, snapshot] = await Promise.all([
    listPersonalRules(ctx),
    buildPortfolioRuleSnapshot(ctx, sources, now),
  ]);

  let sectorName = candidate.sectorName ?? null;
  if (!sectorName && candidate.insCode) {
    const [inst] = await ctx.db
      .select({ sectorName: instrument.sectorName })
      .from(instrument)
      .where(eq(instrument.insCode, candidate.insCode));
    sectorName = inst?.sectorName ?? null;
  }

  const evaluations = evaluatePersonalRules(rules, { ...candidate, sectorName }, snapshot);
  return { evaluations, snapshot };
}

export async function createJournalEntry(
  ctx: WorkspaceCtx,
  input: {
    accountId?: string | null;
    insCode?: string | null;
    symbol: string;
    ledgerEntryId?: string | null;
    proposalId?: string | null;
    action: DecisionAction;
    decidedOn: string;
    horizon?: "scalp" | "swing" | "position" | "long_term";
    thesis: string;
    invalidation?: string | null;
    preMortem?: string | null;
    entryPriceRial?: bigint | null;
    stopLossRial?: bigint | null;
    targetPriceRial?: bigint | null;
    quantity?: bigint | null;
    confidence?: number;
    emotionalState?: "calm" | "fomo" | "anxious" | "revenge" | "overconfident" | "bored";
    biases?: string[];
    strategyTags?: string[];
    ruleChecksSnapshot?: RuleEvaluation[];
    reviewOn?: string | null;
  },
) {
  if (input.accountId) {
    const [acc] = await ctx.db
      .select({ id: brokerageAccount.id })
      .from(brokerageAccount)
      .where(and(eq(brokerageAccount.id, input.accountId), eq(brokerageAccount.organizationId, ctx.organizationId)))
      .limit(1);
    if (!acc) throw new Error("حساب کارگزاری در این فضای کاری پیدا نشد.");
  }
  if (input.ledgerEntryId) {
    const [entry] = await ctx.db
      .select({ id: ledgerEntry.id })
      .from(ledgerEntry)
      .where(and(eq(ledgerEntry.id, input.ledgerEntryId), eq(ledgerEntry.organizationId, ctx.organizationId)))
      .limit(1);
    if (!entry) throw new Error("ردیف دفتر کل در این فضای کاری پیدا نشد.");
  }
  if (input.proposalId) {
    const [prop] = await ctx.db
      .select({ id: proposal.id })
      .from(proposal)
      .where(and(eq(proposal.id, input.proposalId), eq(proposal.organizationId, ctx.organizationId)))
      .limit(1);
    if (!prop) throw new Error("پیشنهاد در این فضای کاری پیدا نشد.");
  }
  const [row] = await ctx.db
    .insert(decisionJournal)
    .values({
      organizationId: ctx.organizationId,
      accountId: input.accountId ?? null,
      insCode: input.insCode ?? null,
      symbol: input.symbol.trim(),
      ledgerEntryId: input.ledgerEntryId ?? null,
      proposalId: input.proposalId ?? null,
      action: input.action,
      decidedOn: input.decidedOn,
      horizon: input.horizon ?? "swing",
      thesis: input.thesis.trim(),
      invalidation: input.invalidation?.trim() || null,
      preMortem: input.preMortem?.trim() || null,
      entryPriceRial: input.entryPriceRial ?? null,
      stopLossRial: input.stopLossRial ?? null,
      targetPriceRial: input.targetPriceRial ?? null,
      quantity: input.quantity ?? null,
      confidence: input.confidence ?? 3,
      emotionalState: input.emotionalState ?? "calm",
      biases: input.biases ?? [],
      strategyTags: input.strategyTags ?? [],
      ruleChecksSnapshot: input.ruleChecksSnapshot ?? [],
      reviewOn: input.reviewOn ?? null,
      createdBy: ctx.userId,
    })
    .returning();
  return row;
}

export async function reviewJournalEntry(
  ctx: WorkspaceCtx,
  id: string,
  review: {
    exitPriceRial?: bigint | null;
    processQuality: QualityRating;
    outcomeQuality: QualityRating;
    ruleAdherence: RuleAdherence;
    lesson: string;
  },
  now = new Date(),
) {
  const [row] = await ctx.db
    .update(decisionJournal)
    .set({
      exitPriceRial: review.exitPriceRial ?? null,
      processQuality: review.processQuality,
      outcomeQuality: review.outcomeQuality,
      ruleAdherence: review.ruleAdherence,
      lesson: review.lesson.trim(),
      reviewedAt: now,
    })
    .where(and(eq(decisionJournal.id, id), eq(decisionJournal.organizationId, ctx.organizationId)))
    .returning();
  if (!row) throw new Error("ورودی ژورنال پیدا نشد.");
  return row;
}

export async function listJournalEntries(ctx: WorkspaceCtx, options?: { limit?: number }) {
  return ctx.db
    .select()
    .from(decisionJournal)
    .where(eq(decisionJournal.organizationId, ctx.organizationId))
    .orderBy(desc(decisionJournal.decidedOn), desc(decisionJournal.createdAt))
    .limit(options?.limit ?? 100);
}

export async function journalDashboard(ctx: WorkspaceCtx, todayIso = tehranDate()) {
  const entries = await listJournalEntries(ctx);
  const summary = summarizeJournal(entries, todayIso);
  return { entries, summary };
}
