import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";

import { fxDaily, indexDaily, instrument } from "@/db/schema";
import { tehranDate } from "@/lib/dates";
import { computeFees } from "@/lib/fees/calculate";
import { replay, type LedgerProblem } from "@/lib/ledger/engine";
import { ensureInstrument, ensureUsdtHistory, performanceHistory, refreshQuotes, syncIndex, syncUsdt, type Quote } from "@/lib/market/service";
import { TEDPIX_INS_CODE, type MarketSources } from "@/lib/market/sources";
import { quantityScale } from "@/lib/quantity";

import { feeSchedule, loadEvents, type WorkspaceCtx } from "./service";
import { consolidate, dailyPerformance, valueHoldings } from "./valuation";

async function bestEffort<T>(label: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    console.warn(`[overview] ${label} failed:`, (error as Error).message);
    return null;
  }
}

async function computeValuation(ctx: WorkspaceCtx, sources: MarketSources, accountIds: string[], now: Date) {
  const today = tehranDate(now);
  const entries = await loadEvents(ctx, accountIds);

  const byAccount = new Map<string, typeof entries>();
  for (const entry of entries) byAccount.set(entry.accountId, [...(byAccount.get(entry.accountId) ?? []), entry]);
  const states = [...byAccount.values()].map((list) => replay(list.map((entry) => entry.event)));
  const problems: LedgerProblem[] = states.flatMap((state) => state.problems);
  const merged = consolidate(states);
  const insCodes = [...merged.positions.keys()];

  await Promise.all(
    insCodes.map((insCode) => bestEffort(`instrument ${insCode}`, () => ensureInstrument(ctx.db, sources, insCode, now))),
  );
  const [quotes, meta, fees] = await Promise.all([
    refreshQuotes(ctx.db, sources, insCodes, now),
    insCodes.length ? ctx.db.select().from(instrument).where(inArray(instrument.insCode, insCodes)) : Promise.resolve([]),
    feeSchedule(ctx.db),
  ]);
  const quoteBy = new Map(quotes.map((quote) => [quote.insCode, quote]));
  const metaBy = new Map(meta.map((row) => [row.insCode, row]));

  const sellCost = (insCode: string, valueRial: bigint) => {
    const inst = metaBy.get(insCode);
    if (!inst) return 0n;
    const result = computeFees({ market: inst.market, kind: inst.kind, side: "sell", valueRial, on: today }, fees);
    return result.feeRial + result.taxRial;
  };

  const valuation = valueHoldings(merged, new Map(quotes.map((quote) => [quote.insCode, quote.closeRial])), sellCost);
  const totalMarket = valuation.totals.marketValueRial;

  const rows = valuation.rows.map((row) => {
    const inst = metaBy.get(row.insCode);
    const quote: Quote | undefined = quoteBy.get(row.insCode);
    // Price at which a sale, after its fee and tax, gives back exactly the cost.
    const saleCost = sellCost(row.insCode, row.costRial);
    const scale = quantityScale(row.insCode);
    const net = row.quantity * (row.costRial - saleCost);
    const breakEvenRial = net > 0n ? (row.costRial * row.costRial * scale + net - 1n) / net : null;
    return {
      ...row,
      breakEvenRial,
      symbol: inst?.symbol ?? row.insCode,
      name: inst?.name ?? "",
      kind: inst?.kind ?? "other",
      tradeDate: quote?.tradeDate ?? null,
      verified: quote?.verified ?? false,
      stale: quote?.stale ?? false,
      weight: row.marketValueRial !== null && totalMarket > 0n ? Number(row.marketValueRial) / Number(totalMarket) : null,
    };
  });

  const since = entries.length ? entries.reduce((min, entry) => (entry.date < min ? entry.date : min), entries[0].date) : null;
  const historicalCodes = new Set(insCodes);
  for (const { event } of entries) {
    if ("insCode" in event && event.insCode) historicalCodes.add(event.insCode);
  }

  return {
    today,
    since,
    rows,
    totals: { ...valuation.totals, realizedPnlRial: merged.realizedPnlRial },
    problems,
    entries,
    historicalCodes: [...historicalCodes],
  };
}

/** Current holdings, totals, and ledger problems without syncing or computing historical benchmark series. */
export async function portfolioValuation(ctx: WorkspaceCtx, sources: MarketSources, accountIds: string[], now = new Date()) {
  const { since, rows, totals, problems } = await computeValuation(ctx, sources, accountIds, now);
  return { since, rows, totals, problems };
}

/** Time-weighted return series compared against TEDPIX and USDT, computed independently of live KPI valuation. */
export async function portfolioPerformanceSeries(ctx: WorkspaceCtx, sources: MarketSources, accountIds: string[], now = new Date()) {
  const today = tehranDate(now);
  const entries = await loadEvents(ctx, accountIds);
  const since = entries.length ? entries.reduce((min, entry) => (entry.date < min ? entry.date : min), entries[0].date) : null;
  if (!since) return { since: null, series: [] };

  const historicalCodes = new Set<string>();
  for (const { event } of entries) {
    if ("insCode" in event && event.insCode) historicalCodes.add(event.insCode);
  }
  const series = await performanceSeries(ctx, sources, entries, [...historicalCodes], since, today, now);
  return { since, series };
}

/** Everything the dashboard shows for a set of accounts, valued now. */
export async function portfolioOverview(ctx: WorkspaceCtx, sources: MarketSources, accountIds: string[], now = new Date()) {
  const { today, since, rows, totals, problems, entries, historicalCodes } = await computeValuation(ctx, sources, accountIds, now);
  const series = since ? await performanceSeries(ctx, sources, entries, historicalCodes, since, today, now) : [];

  return {
    since,
    rows,
    totals,
    series,
    problems,
  };
}

/** Change since the first known value, carrying the last value over days without one. */
function relativeTo(lookup: Map<string, number>) {
  let base: number | null = null;
  let last: number | null = null;
  return (date: string) => {
    last = lookup.get(date) ?? last;
    if (last === null) return null;
    base ??= last;
    return last / base - 1;
  };
}

async function performanceSeries(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  entries: Awaited<ReturnType<typeof loadEvents>>,
  insCodes: string[],
  since: string,
  today: string,
  now: Date,
) {
  const [latestIndex] = await ctx.db.select().from(indexDaily).where(eq(indexDaily.indexCode, TEDPIX_INS_CODE)).orderBy(desc(indexDaily.tradeDate)).limit(1);
  const [baseIndex] = await ctx.db.select().from(indexDaily)
    .where(and(eq(indexDaily.indexCode, TEDPIX_INS_CODE), lte(indexDaily.tradeDate, since)))
    .orderBy(desc(indexDaily.tradeDate)).limit(1);
  const maxAge = latestIndex?.tradeDate === today ? 6 * 60 * 60_000 : 10 * 60_000;
  if (!baseIndex || !latestIndex || latestIndex.fetchedAt.getTime() < now.getTime() - maxAge) {
    const days = Math.ceil((Date.parse(today) - Date.parse(since)) / 86400000);
    await bestEffort("index sync", () => syncIndex(ctx.db, sources, Math.max(400, days + 30)));
  }
  const [todayFx] = await ctx.db
    .select()
    .from(fxDaily)
    .where(and(eq(fxDaily.pair, "USDT_IRR"), eq(fxDaily.rateDate, today)));
  if (!todayFx || todayFx.fetchedAt.getTime() < now.getTime() - 10 * 60 * 1000) {
    await bestEffort("usdt sync", () => syncUsdt(ctx.db, sources, now));
  }
  await bestEffort("usdt history", () => ensureUsdtHistory(ctx.db, sources, since, now));

  const [prices, indexRows, fxRows] = await Promise.all([
    performanceHistory(ctx.db, sources, insCodes, since, now),
    ctx.db
      .select()
      .from(indexDaily)
      .where(and(eq(indexDaily.indexCode, TEDPIX_INS_CODE), gte(indexDaily.tradeDate, since)))
      .orderBy(asc(indexDaily.tradeDate)),
    ctx.db
      .select()
      .from(fxDaily)
      .where(and(eq(fxDaily.pair, "USDT_IRR"), gte(fxDaily.rateDate, since)))
      .orderBy(asc(fxDaily.rateDate)),
  ]);

  const closes = new Map<string, Map<string, bigint>>();
  for (const row of prices) {
    const byDate = closes.get(row.insCode) ?? new Map<string, bigint>();
    byDate.set(row.tradeDate, row.closeRial);
    closes.set(row.insCode, byDate);
  }

  const dates = [...new Set([since, ...indexRows.map((row) => row.tradeDate), ...prices.map((row) => row.tradeDate), today])]
    .filter((date) => date >= since && date <= today)
    .toSorted();

  const performance = dailyPerformance(entries, closes, dates);
  const indexBy = new Map(indexRows.map((row) => [row.tradeDate, Number(row.value)]));
  const fxBy = new Map(fxRows.map((row) => [row.rateDate, Number(row.rateRial)]));

  // Benchmarks start from their last value on or before the start date (it may not be a trading day).
  if (!indexBy.has(since)) {
    const [base] = await ctx.db
      .select()
      .from(indexDaily)
      .where(and(eq(indexDaily.indexCode, TEDPIX_INS_CODE), lte(indexDaily.tradeDate, since)))
      .orderBy(desc(indexDaily.tradeDate))
      .limit(1);
    if (base) indexBy.set(since, Number(base.value));
  }
  if (!fxBy.has(since)) {
    const [base] = await ctx.db
      .select()
      .from(fxDaily)
      .where(and(eq(fxDaily.pair, "USDT_IRR"), lte(fxDaily.rateDate, since)))
      .orderBy(desc(fxDaily.rateDate))
      .limit(1);
    if (base) fxBy.set(since, Number(base.rateRial));
  }

  const indexReturn = relativeTo(indexBy);
  const usdtReturn = relativeTo(fxBy);

  return performance.map((day) => ({
    date: day.date,
    netWorthRial: day.netWorthRial,
    portfolioReturn: day.cumulativeReturn,
    indexReturn: indexReturn(day.date),
    usdtReturn: usdtReturn(day.date),
    hasIndex: indexBy.has(day.date),
    hasUsdt: fxBy.has(day.date),
  }));
}
