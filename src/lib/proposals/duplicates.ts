import { and, eq, gt } from "drizzle-orm";

import { proposal } from "@/db/schema";
import { tradeImportPayload } from "@/lib/import/payload";
import { replay } from "@/lib/ledger/engine";
import { rowToEvent } from "@/lib/ledger/row";
import { loadEntries, type WorkspaceCtx } from "@/lib/portfolio/service";
import { tradeValueRial } from "@/lib/quantity";

import {
  findTradeDuplicateMatches,
  summarizeDuplicateBatchWarning,
  type DuplicateCandidateTrade,
  type ExistingLedgerTrade,
  type ExistingPendingProposal,
  type TradeDuplicateMatch,
} from "./duplicate-match";

export {
  appendTimeToNote,
  extractTimeFromNote,
  findTradeDuplicateMatches,
  normalizeTradeTime,
  summarizeDuplicateBatchWarning,
  type DuplicateCandidateTrade,
  type DuplicateMatchKind,
  type ExistingLedgerTrade,
  type ExistingPendingProposal,
  type TradeDuplicateMatch,
} from "./duplicate-match";

/**
 * Checks a list of candidate trades against the account's active (non-reversed) ledger trades
 * and other non-expired pending trade proposals in the same account.
 */
export async function detectAccountTradeDuplicates(
  ctx: WorkspaceCtx,
  accountId: string,
  candidates: DuplicateCandidateTrade[],
  options: { excludeProposalId?: string; now?: Date } = {},
): Promise<{
  matches: Map<number, TradeDuplicateMatch>;
  summaryWarning: string | null;
  currentCashRial: bigint;
}> {
  const now = options.now ?? new Date();
  const [entries, pendingRows] = await Promise.all([
    loadEntries(ctx, [accountId]),
    ctx.db
      .select({ id: proposal.id, title: proposal.title, payload: proposal.payload })
      .from(proposal)
      .where(
        and(
          eq(proposal.organizationId, ctx.organizationId),
          eq(proposal.kind, "trade_import"),
          eq(proposal.status, "pending"),
          gt(proposal.expiresAt, now),
        ),
      ),
  ]);

  const reversedIds = new Set(entries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
  const activeLedgerTrades: ExistingLedgerTrade[] = [];
  for (const entry of entries) {
    if (reversedIds.has(entry.id)) continue;
    if (entry.kind !== "buy" && entry.kind !== "sell") continue;
    if (!entry.insCode || entry.quantity === null || entry.priceRial === null) continue;
    activeLedgerTrades.push({
      id: entry.id,
      side: entry.kind,
      date: entry.occurredOn,
      insCode: entry.insCode,
      quantity: entry.quantity,
      priceRial: entry.priceRial,
      note: entry.note,
    });
  }

  const otherPending: ExistingPendingProposal[] = [];
  for (const row of pendingRows) {
    if (options.excludeProposalId && row.id === options.excludeProposalId) continue;
    const parsed = tradeImportPayload.safeParse(row.payload);
    if (!parsed.success || parsed.data.accountId !== accountId) continue;
    otherPending.push({
      proposalId: row.id,
      title: row.title,
      trades: parsed.data.trades.map((t) => ({
        insCode: t.insCode,
        symbol: t.symbol,
        side: t.side,
        date: t.date,
        quantity: t.quantity,
        priceRial: t.priceRial,
        executedTime: t.executedTime,
        note: t.note,
        excluded: t.excluded,
      })),
    });
  }

  const state = replay(entries.map(rowToEvent));
  const matches = findTradeDuplicateMatches(candidates, activeLedgerTrades, otherPending);
  const includedCount = candidates.filter((c) => !c.excluded).length;
  const summaryWarning = summarizeDuplicateBatchWarning(matches, includedCount);

  return {
    matches,
    summaryWarning,
    currentCashRial: state.cashRial,
  };
}

/**
 * Estimates whether applying the included trades would leave the account's cash balance negative.
 * Uses gross trade value plus any known fee/tax (a conservative floor when fees are computed on approval).
 */
export function estimateProjectedCashRial(
  currentCashRial: bigint,
  trades: {
    side: "buy" | "sell";
    insCode: string | null;
    quantity: bigint;
    priceRial: bigint;
    feeRial?: bigint | null;
    taxRial?: bigint | null;
    excluded?: boolean;
  }[],
): { projectedCashRial: bigint; netCashDeltaRial: bigint; hasBuys: boolean } {
  let delta = 0n;
  let hasBuys = false;
  for (const trade of trades) {
    if (trade.excluded) continue;
    const gross = tradeValueRial(trade.quantity, trade.priceRial, trade.insCode);
    const fee = trade.feeRial ?? 0n;
    const tax = trade.taxRial ?? 0n;
    if (trade.side === "buy") {
      hasBuys = true;
      delta -= gross + fee + tax;
    } else {
      delta += gross - fee - tax;
    }
  }
  return {
    projectedCashRial: currentCashRial + delta,
    netCashDeltaRial: delta,
    hasBuys,
  };
}
