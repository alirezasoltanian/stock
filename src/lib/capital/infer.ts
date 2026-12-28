import { eq } from "drizzle-orm";

import { capitalSource } from "@/db/schema";
import { formatToman } from "@/lib/format";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { formatQuantityFa, tradeValueRial } from "@/lib/quantity";

import { loadCapitalEntriesForAccounts } from "./allocations";
import {
  CAPITAL_CASH_DUST_THRESHOLD_RIAL,
  computeProportionalAllocation,
  replayCapital,
  UNALLOCATED_SOURCE,
  type CapitalAllocationSlice,
  type CapitalLedgerEntry,
  type CapitalReplayResult,
} from "./engine";

export type CashInferenceResult =
  | { status: "inferred"; sourceId: string; cashRial: bigint }
  | { status: "ambiguous"; candidates: { sourceId: string; cashRial: bigint }[] }
  | { status: "none" };

export type PositionInferenceResult =
  | { status: "inferred"; sourceId: string; quantity: bigint }
  | { status: "ambiguous"; candidates: { sourceId: string; quantity: bigint }[] }
  | { status: "none" };

/**
 * Infers the capital source for a cash-consuming action (buy or withdrawal) inside one account.
 * Automatically infers ONLY when strictly one significant source has positive cash, it is a named source
 * (i.e. unallocated cash <= dust threshold), and its cash covers the required amount (with 5% tolerance for buy fees).
 *
 * Parked dust cash (<= `dustThresholdRial`, default 900,000 Tomans) is ignored whenever another significant
 * source exists or when the dust cannot even cover the required amount, so tiny leftover balances never
 * pollute or trigger ambiguity warnings on unrelated future buys.
 */
export function inferCashSourceFromState(
  capState: CapitalReplayResult,
  accountId: string,
  requiredRial: bigint,
  options: { allowFeeTolerance?: boolean; dustThresholdRial?: bigint } = {},
): CashInferenceResult {
  const dustThreshold = options.dustThresholdRial ?? CAPITAL_CASH_DUST_THRESHOLD_RIAL;
  const coversRequired = (available: bigint) =>
    options.allowFeeTolerance ? available * 105n >= requiredRial * 100n : available >= requiredRial;

  const positive: { sourceId: string; cashRial: bigint }[] = [];
  for (const [sourceId, src] of capState.sources) {
    const cash = src.byAccount.get(accountId)?.cashRial ?? 0n;
    if (cash > 0n) positive.push({ sourceId, cashRial: cash });
  }

  const significant = positive.filter((item) => item.cashRial > dustThreshold);
  const pool =
    significant.length > 0
      ? significant
      : positive.filter((item) => coversRequired(item.cashRial));

  const hasNamed = pool.some((item) => item.sourceId !== UNALLOCATED_SOURCE);
  if (!hasNamed) return { status: "none" };

  if (pool.length === 1 && pool[0].sourceId !== UNALLOCATED_SOURCE) {
    const available = pool[0].cashRial;
    if (coversRequired(available)) {
      return { status: "inferred", sourceId: pool[0].sourceId, cashRial: available };
    }
  }

  return { status: "ambiguous", candidates: pool };
}

/**
 * Infers the capital source for a sell inside one account.
 * Automatically infers ONLY when strictly one source holds shares of `insCode`, it is a named source,
 * and it holds at least `requiredQuantity`.
 */
export function inferPositionHolderFromState(
  capState: CapitalReplayResult,
  accountId: string,
  insCode: string,
  requiredQuantity: bigint,
): PositionInferenceResult {
  const holders: { sourceId: string; quantity: bigint }[] = [];
  for (const [sourceId, src] of capState.sources) {
    const qty = src.byAccount.get(accountId)?.positions.get(insCode)?.quantity ?? 0n;
    if (qty > 0n) holders.push({ sourceId, quantity: qty });
  }

  const hasNamed = holders.some((item) => item.sourceId !== UNALLOCATED_SOURCE);
  if (!hasNamed) return { status: "none" };

  if (holders.length === 1 && holders[0].sourceId !== UNALLOCATED_SOURCE && holders[0].quantity >= requiredQuantity) {
    return { status: "inferred", sourceId: holders[0].sourceId, quantity: holders[0].quantity };
  }

  return { status: "ambiguous", candidates: holders };
}

export type InferredTradeItem<T> = Omit<T, "allocations"> & {
  allocations: { capitalSourceId: string | null; sourceName: string; quantity: bigint }[];
};

export type TradeBatchInference<T> = {
  trades: InferredTradeItem<T>[];
  warnings: string[];
  inferredSources: { symbol: string; side: "buy" | "sell"; sourceName: string }[];
  ambiguous: {
    symbol: string;
    side: "buy" | "sell";
    candidates: { name: string; cashRial?: bigint; quantity?: bigint }[];
  }[];
};

/**
 * Runs sequential deterministic source inference over a batch of pending trades (e.g. from a screenshot or chat).
 * Tracks running cash & holdings across the batch so multiple buys from one funded source all resolve automatically.
 */
export async function inferTradeBatchAllocations<
  T extends {
    symbol: string;
    insCode?: string | null;
    side: "buy" | "sell";
    date: string;
    quantity: bigint;
    priceRial: bigint;
    feeRial?: bigint | null;
    taxRial?: bigint | null;
    allocations?: { capitalSourceId?: string | null; sourceName?: string; quantity: bigint | null }[];
  },
>(ctx: WorkspaceCtx, accountId: string, trades: T[]): Promise<TradeBatchInference<T>> {
  const [sourceRows, loaded] = await Promise.all([
    ctx.db.select({ id: capitalSource.id, name: capitalSource.name }).from(capitalSource).where(eq(capitalSource.organizationId, ctx.organizationId)),
    loadCapitalEntriesForAccounts(ctx.db, ctx.organizationId, [accountId]),
  ]);

  const nameById = new Map(sourceRows.map((row) => [row.id, row.name]));
  const labelOf = (sourceId: string) => (sourceId === UNALLOCATED_SOURCE ? "تخصیص‌نیافته" : (nameById.get(sourceId) ?? sourceId));

  const simEntries: CapitalLedgerEntry[] = [...loaded.entries];
  const simAllocations: CapitalAllocationSlice[] = [...loaded.allocations];
  const reallocations = loaded.reallocations;

  const resultTrades: InferredTradeItem<T>[] = [];
  const warnings: string[] = [];
  const inferredSources: TradeBatchInference<T>["inferredSources"] = [];
  const ambiguous: TradeBatchInference<T>["ambiguous"] = [];

  for (let i = 0; i < trades.length; i++) {
    const trade = trades[i];
    const explicit = (trade.allocations ?? [])
      .filter((slice): slice is { capitalSourceId?: string | null; sourceName?: string; quantity: bigint } => slice.quantity !== null)
      .map((slice) => ({
        capitalSourceId: slice.capitalSourceId ?? null,
        sourceName: slice.sourceName ?? (slice.capitalSourceId ? labelOf(slice.capitalSourceId) : ""),
        quantity: slice.quantity,
      }));

    let chosen = explicit;

    if (chosen.length === 0) {
      const upToDate = simEntries.filter((entry) => entry.date <= trade.date);
      const priorReallocs = reallocations.filter((rel) => rel.date <= trade.date);
      const capState = replayCapital(upToDate, simAllocations, priorReallocs);

      if (trade.side === "buy") {
        const estimatedCost = tradeValueRial(trade.quantity, trade.priceRial, trade.insCode) + (trade.feeRial ?? 0n);
        const inferred = inferCashSourceFromState(capState, accountId, estimatedCost, { allowFeeTolerance: true });
        if (inferred.status === "inferred") {
          const sourceName = labelOf(inferred.sourceId);
          chosen = [{ capitalSourceId: inferred.sourceId, sourceName, quantity: trade.quantity }];
          inferredSources.push({ symbol: trade.symbol, side: "buy", sourceName });
        } else if (inferred.status === "ambiguous") {
          const candidates = inferred.candidates.map((c) => ({ name: labelOf(c.sourceId), cashRial: c.cashRial }));
          ambiguous.push({ symbol: trade.symbol, side: "buy", candidates });
          const summary = candidates.map((c) => `${c.name} (${formatToman(c.cashRial)})`).join("، ");
          warnings.push(`منبع خرید ${trade.symbol} مشخص نشده و چند منبع دارای نقد هستند (${summary})؛ پیش از تأیید منبع را انتخاب کنید.`);
        }
      } else if (trade.side === "sell" && trade.insCode) {
        const inferred = inferPositionHolderFromState(capState, accountId, trade.insCode, trade.quantity);
        if (inferred.status === "inferred") {
          const sourceName = labelOf(inferred.sourceId);
          chosen = [{ capitalSourceId: inferred.sourceId, sourceName, quantity: trade.quantity }];
          inferredSources.push({ symbol: trade.symbol, side: "sell", sourceName });
        } else if (inferred.status === "ambiguous") {
          const candidates = inferred.candidates.map((c) => ({ name: labelOf(c.sourceId), quantity: c.quantity }));
          ambiguous.push({ symbol: trade.symbol, side: "sell", candidates });
          const summary = candidates.map((c) => `${c.name} (${formatQuantityFa(c.quantity, trade.insCode)})`).join("، ");
          warnings.push(`نماد ${trade.symbol} بین چند منبع تقسیم شده (${summary})؛ پیش از تأیید مشخص کنید فروش از کدام منبع باشد.`);
        }
      }
    }

    // Advance running simulation so subsequent trades in the same batch see updated cash and shares.
    if (trade.insCode) {
      const simId = `sim-trade-${i}`;
      simEntries.push({
        id: simId,
        accountId,
        date: trade.date,
        seq: Number.MAX_SAFE_INTEGER - trades.length + i,
        event:
          trade.side === "buy"
            ? { id: simId, kind: "buy", insCode: trade.insCode, quantity: trade.quantity, priceRial: trade.priceRial, feeRial: trade.feeRial ?? 0n }
            : {
                id: simId,
                kind: "sell",
                insCode: trade.insCode,
                quantity: trade.quantity,
                priceRial: trade.priceRial,
                feeRial: trade.feeRial ?? 0n,
                taxRial: trade.taxRial ?? 0n,
              },
      });
      for (const slice of chosen) {
        if (slice.capitalSourceId) {
          simAllocations.push({
            ledgerEntryId: simId,
            capitalSourceId: slice.capitalSourceId,
            quantity: slice.quantity,
            amountRial: null,
          });
        }
      }
    }

    resultTrades.push({ ...trade, allocations: chosen });
  }

  return { trades: resultTrades, warnings, inferredSources, ambiguous };
}

export type CashMoveBatchInference<T> = {
  moves: (Omit<T, "allocations"> & { allocations: { capitalSourceId: string | null; sourceName: string; amountRial: bigint }[] })[];
  warnings: string[];
  inferredSources: { kind: "deposit" | "withdrawal" | "dividend"; sourceName: string }[];
  ambiguous: {
    kind: "withdrawal";
    candidates: { name: string; cashRial: bigint }[];
  }[];
};

/**
 * Runs sequential deterministic source inference for pending cash moves (auto-infers sole cash source on withdrawals,
 * and proportional splits on symbol-linked dividends; leaves deposits untouched).
 */
export async function inferCashMoveBatchAllocations<
  T extends {
    kind: "deposit" | "withdrawal" | "dividend";
    date: string;
    amountRial: bigint;
    insCode?: string | null;
    allocations?: { capitalSourceId?: string | null; sourceName?: string; amountRial: bigint }[];
  },
>(ctx: WorkspaceCtx, accountId: string, moves: T[]): Promise<CashMoveBatchInference<T>> {
  const [sourceRows, loaded] = await Promise.all([
    ctx.db.select({ id: capitalSource.id, name: capitalSource.name }).from(capitalSource).where(eq(capitalSource.organizationId, ctx.organizationId)),
    loadCapitalEntriesForAccounts(ctx.db, ctx.organizationId, [accountId]),
  ]);

  const nameById = new Map(sourceRows.map((row) => [row.id, row.name]));
  const labelOf = (sourceId: string) => (sourceId === UNALLOCATED_SOURCE ? "تخصیص‌نیافته" : (nameById.get(sourceId) ?? sourceId));

  const simEntries: CapitalLedgerEntry[] = [...loaded.entries];
  const simAllocations: CapitalAllocationSlice[] = [...loaded.allocations];
  const reallocations = loaded.reallocations;

  const resultMoves: CashMoveBatchInference<T>["moves"] = [];
  const warnings: string[] = [];
  const inferredSources: CashMoveBatchInference<T>["inferredSources"] = [];
  const ambiguous: CashMoveBatchInference<T>["ambiguous"] = [];

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const explicit = (move.allocations ?? []).map((slice) => ({
      capitalSourceId: slice.capitalSourceId ?? null,
      sourceName: slice.sourceName ?? (slice.capitalSourceId ? labelOf(slice.capitalSourceId) : ""),
      amountRial: slice.amountRial,
    }));

    let chosen = explicit;

    if (chosen.length === 0) {
      if (move.kind === "withdrawal") {
        const upToDate = simEntries.filter((entry) => entry.date <= move.date);
        const priorReallocs = reallocations.filter((rel) => rel.date <= move.date);
        const capState = replayCapital(upToDate, simAllocations, priorReallocs);
        const inferred = inferCashSourceFromState(capState, accountId, move.amountRial);
        if (inferred.status === "inferred") {
          const sourceName = labelOf(inferred.sourceId);
          chosen = [{ capitalSourceId: inferred.sourceId, sourceName, amountRial: move.amountRial }];
          inferredSources.push({ kind: "withdrawal", sourceName });
        } else if (inferred.status === "ambiguous") {
          const candidates = inferred.candidates.map((c) => ({ name: labelOf(c.sourceId), cashRial: c.cashRial }));
          ambiguous.push({ kind: "withdrawal", candidates });
          const summary = candidates.map((c) => `${c.name} (${formatToman(c.cashRial)})`).join("، ");
          warnings.push(`منبع برداشت مشخص نشده و چند منبع دارای نقد هستند (${summary})؛ پیش از تأیید منبع را انتخاب کنید.`);
        }
      } else if (move.kind === "dividend" && move.insCode) {
        const auto = computeProportionalAllocation(simEntries, simAllocations, reallocations, accountId, move.insCode, move.date, move.amountRial);
        if (auto.length > 0) {
          chosen = auto.map((part) => ({
            capitalSourceId: part.capitalSourceId,
            sourceName: labelOf(part.capitalSourceId),
            amountRial: part.share,
          }));
          for (const part of chosen) inferredSources.push({ kind: "dividend", sourceName: part.sourceName });
        }
      }
    }

    const simId = `sim-cash-${i}`;
    simEntries.push({
      id: simId,
      accountId,
      date: move.date,
      seq: Number.MAX_SAFE_INTEGER - moves.length + i,
      event:
        move.kind === "dividend"
          ? { id: simId, kind: "dividend", insCode: move.insCode ?? undefined, amountRial: move.amountRial }
          : { id: simId, kind: move.kind, amountRial: move.amountRial },
    });
    for (const slice of chosen) {
      if (slice.capitalSourceId) {
        simAllocations.push({
          ledgerEntryId: simId,
          capitalSourceId: slice.capitalSourceId,
          quantity: null,
          amountRial: slice.amountRial,
        });
      }
    }

    resultMoves.push({ ...move, allocations: chosen });
  }

  return { moves: resultMoves, warnings, inferredSources, ambiguous };
}
