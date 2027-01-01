import { and, asc, eq, inArray } from "drizzle-orm";

import { brokerageAccount, capitalSource, fundPool, fundUnitEvent, instrument, portfolio, portfolioAccount } from "@/db/schema";
import type { Db } from "@/db/types";
import { tehranDate } from "@/lib/dates";
import { computeFees } from "@/lib/fees/calculate";
import { replay } from "@/lib/ledger/engine";
import { refreshQuotes } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { feeSchedule, loadEvents, recordCashMove, reverseEntry, type WorkspaceCtx } from "@/lib/portfolio/service";
import { consolidate, valueHoldings } from "@/lib/portfolio/valuation";

import {
  computeMicroUnitsForAmount,
  formatMicroUnits,
  parseUnitsToMicro,
  replayFund,
  type FundParticipant,
  type FundProblem,
  type FundUnitEventInput,
} from "./fund-engine";

export class FundUnitError extends Error {
  constructor(readonly problems: FundProblem[]) {
    const messages: Record<FundProblem["code"], string> = {
      insufficient_units: "تعداد واحد درخواستی برای ابطال از موجودی واحدهای این منبع بیشتر است.",
      reversal_target_missing: "رویداد واحدی مورد نظر برای برگشت پیدا نشد.",
      already_reversed: "این رویداد واحدی قبلاً برگردانده شده است.",
      cannot_reverse_reversal: "نمی‌شود یک برگشت را دوباره برگرداند.",
    };
    super(problems.map((problem) => messages[problem.code]).join(" "));
    this.name = "FundUnitError";
  }
}

export async function createFundPool(
  ctx: WorkspaceCtx,
  input: {
    name: string;
    accountId?: string;
    portfolioId?: string;
    initialUnitPriceRial?: bigint;
    note?: string | null;
  },
) {
  const hasAccount = Boolean(input.accountId);
  const hasPortfolio = Boolean(input.portfolioId);
  if (hasAccount === hasPortfolio) {
    throw new Error("برای ساخت صندوق واحدی باید دقیقاً یک حساب کارگزاری یا یک پورتفولیو انتخاب شود.");
  }

  if (input.accountId) {
    const [acc] = await ctx.db
      .select({ id: brokerageAccount.id })
      .from(brokerageAccount)
      .where(and(eq(brokerageAccount.id, input.accountId), eq(brokerageAccount.organizationId, ctx.organizationId)));
    if (!acc) throw new Error("حساب کارگزاری پیدا نشد.");
  }
  if (input.portfolioId) {
    const [port] = await ctx.db
      .select({ id: portfolio.id })
      .from(portfolio)
      .where(and(eq(portfolio.id, input.portfolioId), eq(portfolio.organizationId, ctx.organizationId)));
    if (!port) throw new Error("پورتفولیو پیدا نشد.");
  }

  const initialNav = input.initialUnitPriceRial ?? 10_000n;
  if (initialNav <= 0n) throw new Error("قیمت واحد اولیه باید بیشتر از صفر باشد.");

  const [row] = await ctx.db
    .insert(fundPool)
    .values({
      organizationId: ctx.organizationId,
      name: input.name.trim(),
      accountId: input.accountId ?? null,
      portfolioId: input.portfolioId ?? null,
      initialUnitPriceRial: initialNav,
      note: input.note?.trim() || null,
    })
    .returning();
  return row;
}

export async function listFundPools(ctx: WorkspaceCtx) {
  return ctx.db.select().from(fundPool).where(eq(fundPool.organizationId, ctx.organizationId)).orderBy(asc(fundPool.createdAt));
}

async function resolvePoolAccountIds(db: Db, organizationId: string, pool: typeof fundPool.$inferSelect): Promise<string[]> {
  if (pool.accountId) return [pool.accountId];
  if (!pool.portfolioId) return [];
  const rows = await db
    .select({ accountId: portfolioAccount.accountId })
    .from(portfolioAccount)
    .innerJoin(portfolio, eq(portfolio.id, portfolioAccount.portfolioId))
    .where(and(eq(portfolioAccount.portfolioId, pool.portfolioId), eq(portfolio.organizationId, organizationId)));
  return rows.map((row) => row.accountId);
}

function rowToFundEvent(row: typeof fundUnitEvent.$inferSelect): FundUnitEventInput {
  return {
    id: row.id,
    capitalSourceId: row.capitalSourceId,
    date: row.occurredOn,
    seq: row.seq,
    kind: row.kind,
    amountRial: row.amountRial ?? undefined,
    navPerUnitRial: row.navPerUnitRial ?? undefined,
    microUnits: row.units ? parseUnitsToMicro(String(row.units)) : undefined,
    reversesEventId: row.reversesEventId ?? undefined,
    note: row.note,
  };
}

export type FundPoolOverview = {
  pool: typeof fundPool.$inferSelect;
  accountIds: string[];
  totalMicroUnits: bigint;
  currentNavPerUnitRial: bigint;
  currentNetWorthRial: bigint;
  participants: (FundParticipant & { sourceName: string })[];
  events: {
    id: string;
    date: string;
    kind: "subscription" | "redemption" | "reversal";
    capitalSourceId: string;
    sourceName: string;
    amountRial: bigint | null;
    navPerUnitRial: bigint | null;
    units: string | null;
    note: string | null;
    reversed: boolean;
  }[];
  problems: FundProblem[];
};

async function computeAccountsNetWorthRial(ctx: WorkspaceCtx, sourcesApi: MarketSources, accountIds: string[], now: Date): Promise<bigint> {
  if (accountIds.length === 0) return 0n;
  const today = tehranDate(now);
  const entries = await loadEvents(ctx, accountIds);
  const byAccount = new Map<string, typeof entries>();
  for (const entry of entries) byAccount.set(entry.accountId, [...(byAccount.get(entry.accountId) ?? []), entry]);
  const states = [...byAccount.values()].map((list) => replay(list.map((entry) => entry.event)));
  const merged = consolidate(states);
  const insCodes = [...merged.positions.keys()];
  if (insCodes.length === 0) return merged.cashRial;

  const [quotes, metaRows, fees] = await Promise.all([
    refreshQuotes(ctx.db, sourcesApi, insCodes, now),
    ctx.db.select().from(instrument).where(inArray(instrument.insCode, insCodes)),
    feeSchedule(ctx.db),
  ]);
  const metaBy = new Map(metaRows.map((row) => [row.insCode, row]));
  const sellCost = (insCode: string, valueRial: bigint) => {
    const inst = metaBy.get(insCode);
    if (!inst) return 0n;
    const res = computeFees({ market: inst.market, kind: inst.kind, side: "sell", valueRial, on: today }, fees);
    return res.feeRial + res.taxRial;
  };
  const val = valueHoldings(merged, new Map(quotes.map((q) => [q.insCode, q.closeRial])), sellCost);
  return val.totals.netWorthRial;
}

export async function getFundPoolOverview(
  ctx: WorkspaceCtx,
  sourcesApi: MarketSources,
  fundPoolId: string,
  now = new Date(),
): Promise<FundPoolOverview> {
  const [pool] = await ctx.db
    .select()
    .from(fundPool)
    .where(and(eq(fundPool.id, fundPoolId), eq(fundPool.organizationId, ctx.organizationId)));
  if (!pool) throw new Error("صندوق واحدی پیدا نشد.");

  const accountIds = await resolvePoolAccountIds(ctx.db, ctx.organizationId, pool);
  const [netWorthRial, eventRows] = await Promise.all([
    computeAccountsNetWorthRial(ctx, sourcesApi, accountIds, now),
    ctx.db
      .select()
      .from(fundUnitEvent)
      .where(and(eq(fundUnitEvent.fundPoolId, pool.id), eq(fundUnitEvent.organizationId, ctx.organizationId)))
      .orderBy(asc(fundUnitEvent.occurredOn), asc(fundUnitEvent.seq)),
  ]);

  const sourceIds = [...new Set(eventRows.map((row) => row.capitalSourceId))];
  const sourceRows = sourceIds.length
    ? await ctx.db
        .select({ id: capitalSource.id, name: capitalSource.name })
        .from(capitalSource)
        .where(inArray(capitalSource.id, sourceIds))
    : [];
  const nameById = new Map(sourceRows.map((row) => [row.id, row.name]));

  const replayed = replayFund(
    eventRows.map(rowToFundEvent),
    netWorthRial,
    pool.initialUnitPriceRial,
    tehranDate(now),
  );

  const reversedIds = new Set(eventRows.flatMap((row) => (row.reversesEventId ? [row.reversesEventId] : [])));

  return {
    pool,
    accountIds,
    totalMicroUnits: replayed.totalMicroUnits,
    currentNavPerUnitRial: replayed.currentNavPerUnitRial,
    currentNetWorthRial: replayed.currentNetWorthRial,
    participants: replayed.participants.map((p) => ({
      ...p,
      sourceName: nameById.get(p.capitalSourceId) ?? "نامشخص",
    })),
    events: eventRows.map((row) => ({
      id: row.id,
      date: row.occurredOn,
      kind: row.kind,
      capitalSourceId: row.capitalSourceId,
      sourceName: nameById.get(row.capitalSourceId) ?? "نامشخص",
      amountRial: row.amountRial,
      navPerUnitRial: row.navPerUnitRial,
      units: row.units ? String(row.units) : null,
      note: row.note,
      reversed: reversedIds.has(row.id),
    })),
    problems: replayed.problems,
  };
}

/**
 * Issues (subscription) or redeems (redemption) units for a capital source in a NAV fund pool.
 * When `syncBrokerLedger` is true, also records the matching deposit/withdrawal in the brokerage account atomically.
 */
export async function recordFundUnitEvent(
  ctx: WorkspaceCtx,
  sourcesApi: MarketSources,
  input: {
    fundPoolId: string;
    capitalSourceId: string;
    kind: "subscription" | "redemption";
    date: string;
    amountRial: bigint;
    /** Leave undefined to use the pool's live pre-event NAV per unit. */
    navPerUnitRial?: bigint;
    syncBrokerLedger?: boolean;
    accountIdForLedger?: string;
    note?: string | null;
    now?: Date;
  },
) {
  if (input.amountRial <= 0n) throw new Error("مبلغ باید بیشتر از صفر باشد.");

  const [pool] = await ctx.db
    .select()
    .from(fundPool)
    .where(and(eq(fundPool.id, input.fundPoolId), eq(fundPool.organizationId, ctx.organizationId)));
  if (!pool) throw new Error("صندوق واحدی پیدا نشد.");

  const [src] = await ctx.db
    .select()
    .from(capitalSource)
    .where(and(eq(capitalSource.id, input.capitalSourceId), eq(capitalSource.organizationId, ctx.organizationId)));
  if (!src) throw new Error("منبع سرمایه در این فضای کاری پیدا نشد.");

  const accountIds = await resolvePoolAccountIds(ctx.db, ctx.organizationId, pool);
  const ledgerAccountId = input.accountIdForLedger ?? pool.accountId ?? (accountIds.length === 1 ? accountIds[0] : null);
  if (input.syncBrokerLedger && !ledgerAccountId) {
    throw new Error("برای ثبت خودکار واریز/برداشت در دفتر کل، حساب کارگزاری مقصد را انتخاب کنید.");
  }
  if (input.syncBrokerLedger && ledgerAccountId && !accountIds.includes(ledgerAccountId)) {
    throw new Error("حساب انتخاب‌شده عضو این صندوق نیست.");
  }

  // Compute live pre-event NAV outside the lock so market data fetches don't hold DB locks.
  let navRial = input.navPerUnitRial;
  if (navRial === undefined) {
    const overview = await getFundPoolOverview(ctx, sourcesApi, pool.id, input.now);
    navRial = overview.currentNavPerUnitRial > 0n ? overview.currentNavPerUnitRial : pool.initialUnitPriceRial;
  }
  if (navRial <= 0n) throw new Error("قیمت واحد (NAV) باید بیشتر از صفر باشد.");

  const microUnits = computeMicroUnitsForAmount(input.amountRial, navRial);
  if (microUnits <= 0n) throw new Error("مبلغ نسبت به قیمت واحد بسیار کوچک است.");

  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    await tx
      .select({ id: fundPool.id })
      .from(fundPool)
      .where(and(eq(fundPool.id, pool.id), eq(fundPool.organizationId, ctx.organizationId)))
      .for("update");

    const existingRows = await tx
      .select()
      .from(fundUnitEvent)
      .where(and(eq(fundUnitEvent.fundPoolId, pool.id), eq(fundUnitEvent.organizationId, ctx.organizationId)))
      .orderBy(asc(fundUnitEvent.occurredOn), asc(fundUnitEvent.seq));

    const newId = crypto.randomUUID();
    const candidate: FundUnitEventInput = {
      id: newId,
      capitalSourceId: input.capitalSourceId,
      date: input.date,
      seq: Number.MAX_SAFE_INTEGER,
      kind: input.kind,
      amountRial: input.amountRial,
      navPerUnitRial: navRial!,
      microUnits,
      note: input.note ?? null,
    };

    const existingEvents = existingRows.map(rowToFundEvent);
    const beforeProblems = new Set(replayFund(existingEvents, 0n, pool.initialUnitPriceRial, input.date).problems.map((p) => p.eventId));
    const afterProblems = replayFund([...existingEvents, candidate], 0n, pool.initialUnitPriceRial, input.date).problems;
    const newlyBroken = afterProblems.filter((p) => p.eventId === newId || !beforeProblems.has(p.eventId));
    if (newlyBroken.length > 0) throw new FundUnitError(newlyBroken);

    let ledgerEntryId: string | null = null;
    if (input.syncBrokerLedger && ledgerAccountId) {
      const txCtx = { ...ctx, db: txDb };
      const entry = await recordCashMove(txCtx, {
        accountId: ledgerAccountId,
        kind: input.kind === "subscription" ? "deposit" : "withdrawal",
        date: input.date,
        amountRial: input.amountRial,
        note: input.note?.trim() || `${input.kind === "subscription" ? "صدور واحد" : "ابطال واحد"} ${pool.name} (${src.name})`,
      });
      ledgerEntryId = entry.id;
    }

    const [inserted] = await tx
      .insert(fundUnitEvent)
      .values({
        id: newId,
        organizationId: ctx.organizationId,
        fundPoolId: pool.id,
        capitalSourceId: input.capitalSourceId,
        occurredOn: input.date,
        kind: input.kind,
        amountRial: input.amountRial,
        navPerUnitRial: navRial!,
        units: formatMicroUnits(microUnits),
        ledgerEntryId,
        note: input.note?.trim() || null,
        createdBy: ctx.userId,
      })
      .returning();

    return inserted;
  });
}

export async function reverseFundUnitEvent(ctx: WorkspaceCtx, eventId: string, note?: string) {
  return ctx.db.transaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(fundUnitEvent)
      .where(and(eq(fundUnitEvent.id, eventId), eq(fundUnitEvent.organizationId, ctx.organizationId)));
    if (!target) throw new Error("رویداد واحدی پیدا نشد.");

    await tx
      .select({ id: fundPool.id })
      .from(fundPool)
      .where(eq(fundPool.id, target.fundPoolId))
      .for("update");

    const existingRows = await tx
      .select()
      .from(fundUnitEvent)
      .where(and(eq(fundUnitEvent.fundPoolId, target.fundPoolId), eq(fundUnitEvent.organizationId, ctx.organizationId)))
      .orderBy(asc(fundUnitEvent.occurredOn), asc(fundUnitEvent.seq));

    const reversalId = crypto.randomUUID();
    const candidate: FundUnitEventInput = {
      id: reversalId,
      capitalSourceId: target.capitalSourceId,
      date: target.occurredOn,
      seq: Number.MAX_SAFE_INTEGER,
      kind: "reversal",
      reversesEventId: target.id,
      note: note ?? null,
    };

    const existingEvents = existingRows.map(rowToFundEvent);
    const beforeProblems = new Set(replayFund(existingEvents, 0n, 10_000n, target.occurredOn).problems.map((p) => p.eventId));
    const afterProblems = replayFund([...existingEvents, candidate], 0n, 10_000n, target.occurredOn).problems;
    const newlyBroken = afterProblems.filter((p) => p.eventId === reversalId || !beforeProblems.has(p.eventId));
    if (newlyBroken.length > 0) throw new FundUnitError(newlyBroken);

    const [inserted] = await tx
      .insert(fundUnitEvent)
      .values({
        id: reversalId,
        organizationId: ctx.organizationId,
        fundPoolId: target.fundPoolId,
        capitalSourceId: target.capitalSourceId,
        occurredOn: target.occurredOn,
        kind: "reversal",
        reversesEventId: target.id,
        note: note?.trim() || null,
        createdBy: ctx.userId,
      })
      .returning();

    if (target.ledgerEntryId) {
      await tx
        .transaction(async (savepoint) => {
          await reverseEntry({ ...ctx, db: savepoint as unknown as Db }, target.ledgerEntryId!, note ?? "برگشت رویداد صندوق واحدی");
        })
        .catch(() => undefined);
    }

    return inserted;
  });
}
