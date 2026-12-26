import { and, asc, eq, inArray } from "drizzle-orm";

import { capitalSource, ledgerEntry, ledgerEntryAllocation, sourceReallocation } from "@/db/schema";
import type { Db } from "@/db/types";
import { rowToEvent } from "@/lib/ledger/row";
import { tradeValueRial } from "@/lib/quantity";

import {
  computeProportionalAllocation,
  replayCapital,
  UNALLOCATED_SOURCE,
  type CapitalAllocationSlice,
  type CapitalLedgerEntry,
  type CapitalProblem,
  type CapitalReallocationEvent,
} from "./engine";
import { inferCashSourceFromState, inferPositionHolderFromState } from "./infer";

export type EntryAllocationInput = {
  capitalSourceId: string;
  quantity?: bigint;
  amountRial?: bigint;
};

export class CapitalAllocationError extends Error {
  constructor(readonly problems: CapitalProblem[]) {
    const messages: Record<CapitalProblem["code"], string> = {
      source_insufficient_quantity: "تعداد سهم انتخاب‌شده از موجودی این منبع در این حساب بیشتر است.",
      allocation_exceeds_entry: "جمع تخصیص منابع از مقدار کل رویداد بیشتر است.",
      reallocation_target_missing: "انتقال داخلی مورد نظر برای برگشت پیدا نشد.",
      reallocation_already_reversed: "این انتقال داخلی قبلاً برگردانده شده است.",
      reallocation_cannot_reverse_reversal: "نمی‌شود یک برگشت را دوباره برگرداند.",
    };
    super(problems.map((problem) => messages[problem.code]).join(" "));
    this.name = "CapitalAllocationError";
  }
}

export async function assertSourcesInWorkspace(db: Db, organizationId: string, sourceIds: string[]) {
  const unique = [...new Set(sourceIds)];
  if (unique.length === 0) return;
  const rows = await db
    .select({ id: capitalSource.id })
    .from(capitalSource)
    .where(and(eq(capitalSource.organizationId, organizationId), inArray(capitalSource.id, unique)));
  if (rows.length !== unique.length) throw new Error("یکی از منابع سرمایه در این فضای کاری پیدا نشد.");
}

export async function loadCapitalEntriesForAccounts(db: Db, organizationId: string, accountIds: string[]) {
  if (accountIds.length === 0) {
    return {
      entries: [] as CapitalLedgerEntry[],
      allocations: [] as CapitalAllocationSlice[],
      reallocations: [] as CapitalReallocationEvent[],
    };
  }
  const entryRows = await db
    .select()
    .from(ledgerEntry)
    .where(and(eq(ledgerEntry.organizationId, organizationId), inArray(ledgerEntry.accountId, accountIds)))
    .orderBy(asc(ledgerEntry.occurredOn), asc(ledgerEntry.seq));

  const entryIds = entryRows.map((row) => row.id);
  const [allocRows, reallocRows] = await Promise.all([
    entryIds.length > 0
      ? db
          .select()
          .from(ledgerEntryAllocation)
          .where(and(eq(ledgerEntryAllocation.organizationId, organizationId), inArray(ledgerEntryAllocation.ledgerEntryId, entryIds)))
      : Promise.resolve([]),
    db
      .select()
      .from(sourceReallocation)
      .where(and(eq(sourceReallocation.organizationId, organizationId), inArray(sourceReallocation.accountId, accountIds)))
      .orderBy(asc(sourceReallocation.occurredOn), asc(sourceReallocation.seq)),
  ]);

  const entries: CapitalLedgerEntry[] = entryRows.map((row) => ({
    id: row.id,
    accountId: row.accountId,
    date: row.occurredOn,
    seq: row.seq,
    event: rowToEvent(row),
    note: row.note,
  }));

  const allocations: CapitalAllocationSlice[] = allocRows.map((row) => ({
    ledgerEntryId: row.ledgerEntryId,
    capitalSourceId: row.capitalSourceId,
    quantity: row.quantity,
    amountRial: row.amountRial,
  }));

  const reallocations: CapitalReallocationEvent[] = reallocRows.map((row) => ({
    id: row.id,
    accountId: row.accountId,
    date: row.occurredOn,
    seq: row.seq,
    fromSourceId: row.fromSourceId,
    toSourceId: row.toSourceId,
    insCode: row.insCode,
    quantity: row.quantity,
    amountRial: row.amountRial,
    reversesId: row.reversesId,
    note: row.note,
  }));

  return { entries, allocations, reallocations };
}

/**
 * Validates and attaches allocation slices to a newly inserted ledger entry inside the same DB transaction.
 * Also handles automatic single-source resolution on sells and proportional auto-splitting on dividends/bonus issues.
 */
export async function attachEntryAllocationsInTx(
  tx: Db,
  organizationId: string,
  accountId: string,
  entry: typeof ledgerEntry.$inferSelect,
  slices: EntryAllocationInput[] = [],
  options: { autoSplitByHoldings?: boolean; autoSplitInsCode?: string } = {},
) {
  const { entries, allocations, reallocations } = await loadCapitalEntriesForAccounts(tx, organizationId, [accountId]);
  const priorEntries = entries.filter((item) => item.id !== entry.id);

  let effectiveSlices = slices;

  // Auto-split dividends or bonus issues across named holders when requested and no explicit split was given.
  if (effectiveSlices.length === 0 && options.autoSplitByHoldings) {
    const targetInsCode = options.autoSplitInsCode ?? entry.insCode;
    const total = entry.kind === "bonus_issue" ? (entry.quantity ?? 0n) : (entry.amountRial ?? 0n);
    if (targetInsCode && total > 0n) {
      const auto = computeProportionalAllocation(priorEntries, allocations, reallocations, accountId, targetInsCode, entry.occurredOn, total);
      effectiveSlices = auto.map((item) =>
        entry.kind === "bonus_issue"
          ? { capitalSourceId: item.capitalSourceId, quantity: item.share }
          : { capitalSourceId: item.capitalSourceId, amountRial: item.share },
      );
    }
  }

  // On a buy/withdrawal/sell with no explicit allocations: auto-assign when strictly one named source holds
  // all available cash (for buy/withdrawal) or shares (for sell); reject ambiguous multi-source sells.
  if (effectiveSlices.length === 0) {
    const upToDate = priorEntries.filter((item) => item.date <= entry.occurredOn);
    const priorReallocs = reallocations.filter((item) => item.date <= entry.occurredOn);

    if (entry.kind === "buy" && entry.quantity && entry.priceRial) {
      const capState = replayCapital(upToDate, allocations, priorReallocs);
      const required = tradeValueRial(entry.quantity, entry.priceRial, entry.insCode) + entry.feeRial;
      const inferred = inferCashSourceFromState(capState, accountId, required, { allowFeeTolerance: true });
      if (inferred.status === "inferred") {
        effectiveSlices = [{ capitalSourceId: inferred.sourceId, quantity: entry.quantity }];
      }
    } else if (entry.kind === "withdrawal" && entry.amountRial) {
      const capState = replayCapital(upToDate, allocations, priorReallocs);
      const inferred = inferCashSourceFromState(capState, accountId, entry.amountRial);
      if (inferred.status === "inferred") {
        effectiveSlices = [{ capitalSourceId: inferred.sourceId, amountRial: entry.amountRial }];
      }
    } else if (entry.kind === "sell" && entry.insCode && entry.quantity) {
      const capState = replayCapital(upToDate, allocations, priorReallocs);
      const inferred = inferPositionHolderFromState(capState, accountId, entry.insCode, entry.quantity);
      if (inferred.status === "inferred") {
        effectiveSlices = [{ capitalSourceId: inferred.sourceId, quantity: entry.quantity }];
      } else if (inferred.status === "ambiguous") {
        const unallocQty = capState.sources.get(UNALLOCATED_SOURCE)?.byAccount.get(accountId)?.positions.get(entry.insCode)?.quantity ?? 0n;
        if (unallocQty < entry.quantity) {
          throw new Error("این نماد بین چند منبع سرمایه تقسیم شده است؛ لطفاً مشخص کنید فروش از کدام منبع (یا به چه نسبتی) باشد.");
        }
      }
    }
  }

  if (effectiveSlices.length === 0) return;

  await assertSourcesInWorkspace(
    tx,
    organizationId,
    effectiveSlices.map((slice) => slice.capitalSourceId),
  );

  const isPositionEntry =
    entry.kind === "opening_position" ||
    entry.kind === "buy" ||
    entry.kind === "sell" ||
    entry.kind === "bonus_issue" ||
    ((entry.kind === "transfer_out" || entry.kind === "transfer_in") && Boolean(entry.insCode));

  const merged = new Map<string, { quantity: bigint | null; amountRial: bigint | null }>();
  for (const slice of effectiveSlices) {
    const val = isPositionEntry ? slice.quantity : slice.amountRial;
    if (!val || val <= 0n) continue;
    const prev = merged.get(slice.capitalSourceId);
    if (isPositionEntry) merged.set(slice.capitalSourceId, { quantity: (prev?.quantity ?? 0n) + val, amountRial: null });
    else merged.set(slice.capitalSourceId, { quantity: null, amountRial: (prev?.amountRial ?? 0n) + val });
  }
  if (merged.size === 0) return;

  const limit = isPositionEntry ? (entry.quantity ?? 0n) : (entry.amountRial ?? 0n);
  const sum = [...merged.values()].reduce((acc, item) => acc + (isPositionEntry ? (item.quantity ?? 0n) : (item.amountRial ?? 0n)), 0n);
  if (sum > limit) {
    throw new CapitalAllocationError([{ entryId: entry.id, sourceId: UNALLOCATED_SOURCE, code: "allocation_exceeds_entry" }]);
  }

  const added: CapitalAllocationSlice[] = [...merged.entries()].map(([capitalSourceId, val]) => ({
    ledgerEntryId: entry.id,
    capitalSourceId,
    quantity: val.quantity,
    amountRial: val.amountRial,
  }));

  const before = new Set(replayCapital(priorEntries, allocations, reallocations).problems.map((p) => `${p.entryId}:${p.sourceId}:${p.code}`));
  const after = replayCapital(entries, [...allocations, ...added], reallocations).problems;
  const caused = after.filter((p) => p.entryId === entry.id || !before.has(`${p.entryId}:${p.sourceId}:${p.code}`));
  if (caused.length > 0) throw new CapitalAllocationError(caused);

  await tx.insert(ledgerEntryAllocation).values(
    added.map((slice) => ({
      organizationId,
      ledgerEntryId: slice.ledgerEntryId,
      capitalSourceId: slice.capitalSourceId,
      quantity: slice.quantity,
      amountRial: slice.amountRial,
    })),
  );
}
