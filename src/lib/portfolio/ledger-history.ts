import { inArray } from "drizzle-orm";

import { instrument } from "@/db/schema";
import { isoToJalali } from "@/lib/dates";
import { refreshQuotes, type Quote } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { tradeValueRial } from "@/lib/quantity";

import { listAccounts, loadEntries, type WorkspaceCtx } from "./service";

export type LedgerHistoryKind =
  | "opening_position"
  | "opening_cash"
  | "buy"
  | "sell"
  | "deposit"
  | "withdrawal"
  | "dividend"
  | "bonus_issue"
  | "transfer_out"
  | "transfer_in"
  | "reversal";

export type LedgerHistoryFilter = {
  accountId?: string;
  tag?: string;
  kind?: LedgerHistoryKind;
  search?: string;
  includeReversed?: boolean;
  limit?: number;
};

const norm = (value: string) => normalizeFa(value).toLowerCase();

/**
 * Queries ledger entries with notes, strategy tags, and deterministic cash/position totals.
 * Designed so both UI and assistant can inspect deposits, notes, and tag-grouped budgets (e.g. رهن-مغازه).
 */
export async function queryLedgerHistory(ctx: WorkspaceCtx, sources: MarketSources, filter: LedgerHistoryFilter = {}) {
  const accounts = await listAccounts(ctx);
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const targetAccountIds = filter.accountId
    ? accountById.has(filter.accountId)
      ? [filter.accountId]
      : []
    : accounts.map((account) => account.id);

  const allEntries = await loadEntries(ctx, targetAccountIds);
  const reversedIds = new Set(allEntries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));

  const insCodes = [...new Set(allEntries.flatMap((entry) => (entry.insCode ? [entry.insCode] : [])))];
  const instruments = insCodes.length
    ? await ctx.db
        .select({ insCode: instrument.insCode, symbol: instrument.symbol, name: instrument.name })
        .from(instrument)
        .where(inArray(instrument.insCode, insCodes))
    : [];
  const symbolByInsCode = new Map(instruments.map((item) => [item.insCode, item.symbol]));

  const normalizedTag = filter.tag?.trim() ? norm(filter.tag) : null;
  const normalizedSearch = filter.search?.trim() ? norm(filter.search) : null;
  const includeReversed = filter.includeReversed ?? false;

  const matched = allEntries.filter((entry) => {
    const isReversed = reversedIds.has(entry.id);
    if (!includeReversed && (entry.kind === "reversal" || isReversed)) return false;
    if (filter.kind && entry.kind !== filter.kind) return false;
    if (normalizedTag && !entry.strategyTags.some((tag) => norm(tag) === normalizedTag)) return false;
    if (normalizedSearch) {
      const symbol = entry.insCode ? (symbolByInsCode.get(entry.insCode) ?? entry.insCode) : "";
      const haystack = [entry.note ?? "", symbol, ...entry.strategyTags].map(norm).join(" ");
      if (!haystack.includes(normalizedSearch)) return false;
    }
    return true;
  });

  // Deterministic summary across all active (non-reversed, non-reversal) matched entries.
  let depositsRial = 0n;
  let withdrawalsRial = 0n;
  let dividendsRial = 0n;
  let buysTotalRial = 0n;
  let sellsNetRial = 0n;

  const positionMap = new Map<
    string,
    { insCode: string; symbol: string; boughtQuantity: bigint; soldQuantity: bigint; totalBuyCostRial: bigint; totalSellProceedsRial: bigint }
  >();

  for (const entry of matched) {
    if (entry.kind === "reversal" || reversedIds.has(entry.id)) continue;
    switch (entry.kind) {
      case "deposit":
        depositsRial += entry.amountRial ?? 0n;
        break;
      case "withdrawal":
        withdrawalsRial += entry.amountRial ?? 0n;
        break;
      case "dividend":
        dividendsRial += entry.amountRial ?? 0n;
        break;
      case "buy": {
        const qty = entry.quantity ?? 0n;
        const price = entry.priceRial ?? 0n;
        const cost = tradeValueRial(qty, price, entry.insCode) + entry.feeRial;
        buysTotalRial += cost;
        if (entry.insCode) {
          const current = positionMap.get(entry.insCode) ?? {
            insCode: entry.insCode,
            symbol: symbolByInsCode.get(entry.insCode) ?? entry.insCode,
            boughtQuantity: 0n,
            soldQuantity: 0n,
            totalBuyCostRial: 0n,
            totalSellProceedsRial: 0n,
          };
          current.boughtQuantity += qty;
          current.totalBuyCostRial += cost;
          positionMap.set(entry.insCode, current);
        }
        break;
      }
      case "sell": {
        const qty = entry.quantity ?? 0n;
        const price = entry.priceRial ?? 0n;
        const proceeds = tradeValueRial(qty, price, entry.insCode) - entry.feeRial - entry.taxRial;
        sellsNetRial += proceeds;
        if (entry.insCode) {
          const current = positionMap.get(entry.insCode) ?? {
            insCode: entry.insCode,
            symbol: symbolByInsCode.get(entry.insCode) ?? entry.insCode,
            boughtQuantity: 0n,
            soldQuantity: 0n,
            totalBuyCostRial: 0n,
            totalSellProceedsRial: 0n,
          };
          current.soldQuantity += qty;
          current.totalSellProceedsRial += proceeds;
          positionMap.set(entry.insCode, current);
        }
        break;
      }
      default:
        break;
    }
  }

  const openInsCodes = [...positionMap.values()].filter((pos) => pos.boughtQuantity > pos.soldQuantity).map((pos) => pos.insCode);
  let quoteBy = new Map<string, Quote>();
  if (openInsCodes.length > 0) {
    try {
      const quotes = await refreshQuotes(ctx.db, sources, openInsCodes);
      quoteBy = new Map(quotes.map((quote) => [quote.insCode, quote]));
    } catch {
      // Keep summary working even if market quotes are temporarily unreachable.
    }
  }

  const unpricedSymbols: string[] = [];
  let holdingsMarketValueRial = 0n;
  const positions = [...positionMap.values()].map((pos) => {
    const netQuantity = pos.boughtQuantity - pos.soldQuantity;
    const quote = netQuantity > 0n ? quoteBy.get(pos.insCode) : undefined;
    const estimatedMarketValueRial = netQuantity > 0n ? (quote ? tradeValueRial(netQuantity, quote.closeRial, pos.insCode) : null) : 0n;
    if (netQuantity > 0n) {
      if (estimatedMarketValueRial !== null) holdingsMarketValueRial += estimatedMarketValueRial;
      else unpricedSymbols.push(pos.symbol);
    }
    const estimatedPnlRial =
      netQuantity >= 0n && estimatedMarketValueRial !== null
        ? pos.totalSellProceedsRial + estimatedMarketValueRial - pos.totalBuyCostRial
        : null;
    return {
      insCode: pos.insCode,
      symbol: pos.symbol,
      boughtQuantity: pos.boughtQuantity,
      soldQuantity: pos.soldQuantity,
      netQuantity,
      totalBuyCostRial: pos.totalBuyCostRial,
      totalSellProceedsRial: pos.totalSellProceedsRial,
      latestCloseRial: quote?.closeRial ?? null,
      latestCloseDate: quote?.tradeDate ?? null,
      estimatedMarketValueRial,
      estimatedPnlRial,
    };
  });

  const netCashRemainingRial = depositsRial + dividendsRial + sellsNetRial - withdrawalsRial - buysTotalRial;
  const totalEstimatedValueRial = unpricedSymbols.length === 0 ? netCashRemainingRial + holdingsMarketValueRial : null;

  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const newest = matched.toReversed().slice(0, limit);

  return {
    totalMatched: matched.length,
    entries: newest.map((entry) => {
      const account = accountById.get(entry.accountId);
      return {
        id: entry.id,
        accountId: entry.accountId,
        accountLabel: account ? `${account.holderName} · ${account.brokerName}` : entry.accountId,
        date: entry.occurredOn,
        dateJalali: isoToJalali(entry.occurredOn),
        kind: entry.kind,
        insCode: entry.insCode,
        symbol: entry.insCode ? (symbolByInsCode.get(entry.insCode) ?? entry.insCode) : null,
        quantity: entry.quantity,
        priceRial: entry.priceRial,
        amountRial: entry.amountRial,
        feeRial: entry.feeRial,
        taxRial: entry.taxRial,
        strategyTags: entry.strategyTags,
        note: entry.note,
        source: entry.source,
        reversed: reversedIds.has(entry.id),
      };
    }),
    summary: {
      depositsRial,
      withdrawalsRial,
      dividendsRial,
      buysTotalRial,
      sellsNetRial,
      netCashRemainingRial,
      holdingsMarketValueRial: unpricedSymbols.length === 0 ? holdingsMarketValueRial : null,
      totalEstimatedValueRial,
      unpricedSymbols,
    },
    positions,
  };
}
