import { inArray } from "drizzle-orm";

import { instrument } from "@/db/schema";
import { tehranDate } from "@/lib/dates";
import { computeFees } from "@/lib/fees/calculate";
import { ensureInstrument, performanceHistory, refreshQuotes } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { feeSchedule, listAccounts, type WorkspaceCtx } from "@/lib/portfolio/service";
import { dailyPerformance, valueHoldings, type HoldingRow } from "@/lib/portfolio/valuation";

import { replayCapital, UNALLOCATED_SOURCE, type SourceCashFlow } from "./engine";
import { xirr, type DatedCashFlow } from "./math";
import { listCapitalSources, loadCapitalEntriesForAccounts, type CapitalSourceKind } from "./service";

export type CapitalHoldingRow = HoldingRow & {
  symbol: string;
  name: string;
  kind: string;
  weight: number | null;
};

export type CapitalSourceReport = {
  sourceId: string;
  name: string;
  kind: CapitalSourceKind | "unallocated";
  isUnallocated: boolean;
  archived: boolean;
  note: string | null;
  cashRial: bigint;
  costRial: bigint;
  marketValueRial: bigint;
  liquidationValueRial: bigint;
  netWorthRial: bigint;
  realizedPnlRial: bigint;
  unrealizedPnlRial: bigint;
  depositsRial: bigint;
  withdrawalsRial: bigint;
  dividendsRial: bigint;
  netInvestedRial: bigint;
  netProfitRial: bigint;
  simpleReturnPct: number | null;
  twr: number | null;
  xirr: number | null;
  missingPrices: string[];
  holdings: CapitalHoldingRow[];
  byAccount: {
    accountId: string;
    accountLabel: string;
    cashRial: bigint;
    holdings: { insCode: string; symbol: string; quantity: bigint; costRial: bigint }[];
  }[];
  cashFlows: SourceCashFlow[];
};

export type AccountCapitalSnapshot = {
  sources: {
    sourceId: string;
    name: string;
    kind: CapitalSourceKind | "unallocated";
    isUnallocated: boolean;
    cashRial: bigint;
    holdings: { insCode: string; symbol: string; quantity: bigint; costRial: bigint }[];
  }[];
  /** Maps insCode -> list of sources currently holding shares of this instrument in this account. */
  holdersByInsCode: Record<string, { sourceId: string; name: string; isUnallocated: boolean; quantity: bigint }[]>;
  /** Maps ledgerEntryId -> allocations on that entry for display in the account ledger table. */
  allocationsByEntry: Record<string, { sourceId: string; name: string; quantity: bigint | null; amountRial: bigint | null }[]>;
};

async function bestEffort<T>(label: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    console.warn(`[capital overview] ${label} failed:`, (error as Error).message);
    return null;
  }
}

/**
 * Full valuation and performance report for all capital sources in the workspace (or one account).
 * Includes both TWR (time-weighted return) and XIRR (money-weighted return across multi-date deposits).
 */
export async function capitalSourcesOverview(
  ctx: WorkspaceCtx,
  sourcesApi: MarketSources,
  options: { accountId?: string; includeArchived?: boolean; now?: Date } = {},
) {
  const now = options.now ?? new Date();
  const today = tehranDate(now);
  const [accounts, sourceRows] = await Promise.all([
    listAccounts(ctx),
    listCapitalSources(ctx, { includeArchived: options.includeArchived ?? true }),
  ]);

  const accountById = new Map(accounts.map((acc) => [acc.id, acc]));
  const targetAccountIds = options.accountId
    ? accountById.has(options.accountId)
      ? [options.accountId]
      : []
    : accounts.map((acc) => acc.id);

  const { entries, allocations, reallocations } = await loadCapitalEntriesForAccounts(ctx.db, ctx.organizationId, targetAccountIds);
  const replayed = replayCapital(entries, allocations, reallocations);

  const allInsCodes = new Set<string>();
  for (const src of replayed.sources.values()) {
    for (const insCode of src.positions.keys()) allInsCodes.add(insCode);
    for (const ev of src.events) {
      if ("insCode" in ev.event && ev.event.insCode) allInsCodes.add(ev.event.insCode);
    }
  }
  const insCodeList = [...allInsCodes];
  for (const insCode of insCodeList) {
    await bestEffort(`instrument ${insCode}`, () => ensureInstrument(ctx.db, sourcesApi, insCode, now));
  }
  const [quotes, metaRows, fees] = await Promise.all([
    insCodeList.length > 0 ? refreshQuotes(ctx.db, sourcesApi, insCodeList, now) : Promise.resolve([]),
    insCodeList.length > 0 ? ctx.db.select().from(instrument).where(inArray(instrument.insCode, insCodeList)) : Promise.resolve([]),
    feeSchedule(ctx.db),
  ]);

  const priceMap = new Map(quotes.map((q) => [q.insCode, q.closeRial]));
  const metaBy = new Map(metaRows.map((row) => [row.insCode, row]));
  const sellCost = (insCode: string, valueRial: bigint) => {
    const inst = metaBy.get(insCode);
    if (!inst) return 0n;
    const fee = computeFees({ market: inst.market, kind: inst.kind, side: "sell", valueRial, on: today }, fees);
    return fee.feeRial + fee.taxRial;
  };

  // Load stored historical closes for TWR calculation across sources.
  const earliestDate = entries.length > 0 ? entries[0].date : null;
  const priceHistory = earliestDate ? await performanceHistory(ctx.db, sourcesApi, insCodeList, earliestDate, now) : [];
  const closesByIns = new Map<string, Map<string, bigint>>();
  for (const row of priceHistory) {
    const byDate = closesByIns.get(row.insCode) ?? new Map<string, bigint>();
    byDate.set(row.tradeDate, row.closeRial);
    closesByIns.set(row.insCode, byDate);
  }
  for (const q of quotes) {
    const byDate = closesByIns.get(q.insCode) ?? new Map<string, bigint>();
    byDate.set(q.tradeDate, q.closeRial);
    closesByIns.set(q.insCode, byDate);
  }

  const allSourceMeta = new Map(sourceRows.map((row) => [row.id, row]));
  const orderedIds = sourceRows.map((row) => row.id);
  if (replayed.sources.has(UNALLOCATED_SOURCE)) orderedIds.push(UNALLOCATED_SOURCE);

  const reports: CapitalSourceReport[] = [];

  for (const sourceId of orderedIds) {
    const isUnallocated = sourceId === UNALLOCATED_SOURCE;
    const meta = isUnallocated ? null : allSourceMeta.get(sourceId) ?? null;
    if (!isUnallocated && !meta) continue;
    if (!options.includeArchived && meta?.archived && !replayed.sources.has(sourceId)) continue;

    const state = replayed.sources.get(sourceId);
    const positions = state?.positions ?? new Map();
    const cashRial = state?.cashRial ?? 0n;
    const val = valueHoldings({ positions, cashRial }, priceMap, sellCost);

    const totalMarket = val.totals.marketValueRial;
    const holdings: CapitalHoldingRow[] = val.rows.map((row) => {
      const inst = metaBy.get(row.insCode);
      return {
        ...row,
        symbol: inst?.symbol ?? row.insCode,
        name: inst?.name ?? "",
        kind: inst?.kind ?? "other",
        weight: row.marketValueRial !== null && totalMarket > 0n ? Number(row.marketValueRial) / Number(totalMarket) : null,
      };
    });

    const cashFlows = state?.cashFlows ?? [];
    const depositsRial = state?.depositsRial ?? 0n;
    const withdrawalsRial = state?.withdrawalsRial ?? 0n;
    const dividendsRial = state?.dividendsRial ?? 0n;

    // Net invested reflects total capital that entered this source minus capital that left it (including internal reallocations).
    const totalInflowRial = cashFlows.filter((f) => f.amountRial > 0n).reduce((s, f) => s + f.amountRial, 0n);
    const totalOutflowRial = cashFlows.filter((f) => f.amountRial < 0n).reduce((s, f) => s + -f.amountRial, 0n);
    const netInvestedRial = totalInflowRial - totalOutflowRial;
    const netProfitRial = val.totals.netWorthRial + totalOutflowRial - totalInflowRial;
    const simpleReturnPct = totalInflowRial > 0n ? Number(netProfitRial) / Number(totalInflowRial) : null;

    // XIRR: investor outflows (deposits into source) are negative; withdrawals + terminal net worth are positive.
    const xirrFlows: DatedCashFlow[] = cashFlows.map((flow) => ({
      date: flow.date,
      amount: -Number(flow.amountRial),
    }));
    if (val.totals.netWorthRial > 0n) {
      xirrFlows.push({ date: today, amount: Number(val.totals.netWorthRial) });
    }
    const sourceXirr = xirr(xirrFlows);

    // TWR via dailyPerformance on this source's events.
    let twr: number | null = null;
    if (state && state.events.length > 0) {
      const firstDate = state.events.reduce((min, item) => (item.date < min ? item.date : min), state.events[0].date);
      const dateSet = new Set<string>([firstDate, today]);
      for (const item of state.events) dateSet.add(item.date);
      for (const byDate of closesByIns.values()) {
        for (const d of byDate.keys()) if (d >= firstDate && d <= today) dateSet.add(d);
      }
      const dates = [...dateSet].toSorted();
      const perf = dailyPerformance(state.events, closesByIns, dates);
      const last = perf.at(-1);
      if (last && Number.isFinite(last.cumulativeReturn)) twr = last.cumulativeReturn;
    }

    const byAccount = [...(state?.byAccount.values() ?? [])].map((acc) => {
      const account = accountById.get(acc.accountId);
      return {
        accountId: acc.accountId,
        accountLabel: account ? `${account.holderName} · ${account.brokerName}` : acc.accountId,
        cashRial: acc.cashRial,
        holdings: [...acc.positions.entries()].map(([insCode, pos]) => ({
          insCode,
          symbol: metaBy.get(insCode)?.symbol ?? insCode,
          quantity: pos.quantity,
          costRial: pos.costRial,
        })),
      };
    });

    // Skip empty unallocated bucket so UI stays clean when everything is allocated.
    if (isUnallocated && cashRial === 0n && positions.size === 0 && cashFlows.length === 0) continue;

    reports.push({
      sourceId,
      name: isUnallocated ? "تخصیص‌نیافته" : meta!.name,
      kind: isUnallocated ? "unallocated" : meta!.kind,
      isUnallocated,
      archived: meta?.archived ?? false,
      note: meta?.note ?? null,
      cashRial,
      costRial: val.totals.costRial,
      marketValueRial: val.totals.marketValueRial,
      liquidationValueRial: val.totals.liquidationValueRial,
      netWorthRial: val.totals.netWorthRial,
      realizedPnlRial: state?.realizedPnlRial ?? 0n,
      unrealizedPnlRial: val.totals.unrealizedPnlRial,
      depositsRial,
      withdrawalsRial,
      dividendsRial,
      netInvestedRial,
      netProfitRial,
      simpleReturnPct,
      twr,
      xirr: sourceXirr,
      missingPrices: val.totals.missingPrices,
      holdings,
      byAccount,
      cashFlows,
    });
  }

  return {
    reports,
    problems: replayed.problems,
  };
}

/**
 * Fast, zero-network snapshot of capital sources inside one brokerage account.
 * Powers account dialogs (showing available cash per source on buy/withdrawal, and holdings per source on sell/transfer).
 */
export async function accountCapitalSnapshot(ctx: WorkspaceCtx, accountId: string): Promise<AccountCapitalSnapshot> {
  const [sourceRows, { entries, allocations, reallocations }] = await Promise.all([
    listCapitalSources(ctx, { includeArchived: true }),
    loadCapitalEntriesForAccounts(ctx.db, ctx.organizationId, [accountId]),
  ]);

  const replayed = replayCapital(entries, allocations, reallocations);
  const nameById = new Map(sourceRows.map((row) => [row.id, row.name]));
  const kindById = new Map(sourceRows.map((row) => [row.id, row.kind]));

  const insCodes = new Set<string>();
  for (const src of replayed.sources.values()) {
    const acc = src.byAccount.get(accountId);
    if (!acc) continue;
    for (const insCode of acc.positions.keys()) insCodes.add(insCode);
  }
  const symbols = new Map(
    (insCodes.size > 0
      ? await ctx.db
          .select({ insCode: instrument.insCode, symbol: instrument.symbol })
          .from(instrument)
          .where(inArray(instrument.insCode, [...insCodes]))
      : []
    ).map((row) => [row.insCode, row.symbol]),
  );

  const holdersByInsCode: AccountCapitalSnapshot["holdersByInsCode"] = {};
  const sources: AccountCapitalSnapshot["sources"] = [];

  for (const row of sourceRows) {
    if (row.archived && !replayed.sources.has(row.id)) continue;
    const acc = replayed.sources.get(row.id)?.byAccount.get(accountId);
    const holdings = [...(acc?.positions.entries() ?? [])].map(([insCode, pos]) => {
      holdersByInsCode[insCode] = [
        ...(holdersByInsCode[insCode] ?? []),
        { sourceId: row.id, name: row.name, isUnallocated: false, quantity: pos.quantity },
      ];
      return { insCode, symbol: symbols.get(insCode) ?? insCode, quantity: pos.quantity, costRial: pos.costRial };
    });
    sources.push({
      sourceId: row.id,
      name: row.name,
      kind: row.kind,
      isUnallocated: false,
      cashRial: acc?.cashRial ?? 0n,
      holdings,
    });
  }

  const unallocAcc = replayed.sources.get(UNALLOCATED_SOURCE)?.byAccount.get(accountId);
  if (unallocAcc && (unallocAcc.cashRial !== 0n || unallocAcc.positions.size > 0)) {
    const holdings = [...unallocAcc.positions.entries()].map(([insCode, pos]) => {
      holdersByInsCode[insCode] = [
        ...(holdersByInsCode[insCode] ?? []),
        { sourceId: UNALLOCATED_SOURCE, name: "تخصیص‌نیافته", isUnallocated: true, quantity: pos.quantity },
      ];
      return { insCode, symbol: symbols.get(insCode) ?? insCode, quantity: pos.quantity, costRial: pos.costRial };
    });
    sources.push({
      sourceId: UNALLOCATED_SOURCE,
      name: "تخصیص‌نیافته",
      kind: "unallocated",
      isUnallocated: true,
      cashRial: unallocAcc.cashRial,
      holdings,
    });
  }

  const allocationsByEntry: AccountCapitalSnapshot["allocationsByEntry"] = {};
  for (const slice of allocations) {
    allocationsByEntry[slice.ledgerEntryId] = [
      ...(allocationsByEntry[slice.ledgerEntryId] ?? []),
      {
        sourceId: slice.capitalSourceId,
        name: nameById.get(slice.capitalSourceId) ?? "منبع حذف‌شده",
        quantity: slice.quantity,
        amountRial: slice.amountRial,
      },
    ];
  }

  // Keep kindById referenced to avoid unused warnings if refactored later
  void kindById;

  return { sources, holdersByInsCode, allocationsByEntry };
}
