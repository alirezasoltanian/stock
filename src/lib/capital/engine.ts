import { averagePriceRial, type LedgerEvent, type Position } from "@/lib/ledger/engine";
import { tradeValueRial } from "@/lib/quantity";

import { distributeBigInt } from "./math";

export const UNALLOCATED_SOURCE = "__unallocated__";

/**
 * Leftover cash or rounding shortfall up to 900,000 Tomans (9,000,000 Rials) caused by
 * discrete integer share quantities and brokerage fees. Below this threshold:
 * 1. Parked dust in a named source does not trigger ambiguity prompts on future buys.
 * 2. One-click settlement (sweep leftover to unallocated / top-up deficit from unallocated) is offered.
 */
export const CAPITAL_CASH_DUST_THRESHOLD_RIAL = 9_000_000n;

export type CapitalLedgerEntry = {
  id: string;
  accountId: string;
  date: string;
  seq: number;
  event: LedgerEvent;
  note?: string | null;
};

export type CapitalAllocationSlice = {
  ledgerEntryId: string;
  capitalSourceId: string;
  quantity: bigint | null;
  amountRial: bigint | null;
};

export type CapitalReallocationEvent = {
  id: string;
  accountId: string;
  date: string;
  seq: number;
  fromSourceId: string | null;
  toSourceId: string | null;
  insCode: string | null;
  quantity: bigint | null;
  amountRial: bigint | null;
  reversesId: string | null;
  note?: string | null;
};

export type CapitalProblemCode =
  | "source_insufficient_quantity"
  | "allocation_exceeds_entry"
  | "reallocation_target_missing"
  | "reallocation_already_reversed"
  | "reallocation_cannot_reverse_reversal";

export type CapitalProblem = {
  entryId: string;
  sourceId: string;
  code: CapitalProblemCode;
};

export type SourceCashFlow = {
  date: string;
  accountId: string;
  entryId: string;
  kind: "opening_cash" | "opening_position" | "deposit" | "withdrawal" | "reallocation_in" | "reallocation_out" | "transfer_in" | "transfer_out";
  /** Positive = capital entered this source; negative = capital left this source. */
  amountRial: bigint;
  insCode?: string;
  quantity?: bigint;
  note?: string | null;
};

export type SourceAccountState = {
  accountId: string;
  cashRial: bigint;
  positions: Map<string, Position>;
  realizedPnlRial: bigint;
  depositsRial: bigint;
  withdrawalsRial: bigint;
  dividendsRial: bigint;
};

export type CapitalSourceState = {
  sourceId: string;
  cashRial: bigint;
  positions: Map<string, Position>;
  byAccount: Map<string, SourceAccountState>;
  realizedPnlRial: bigint;
  depositsRial: bigint;
  withdrawalsRial: bigint;
  dividendsRial: bigint;
  cashFlows: SourceCashFlow[];
  /** Per-source synthetic ledger events for TWR daily performance calculation. */
  events: { date: string; event: LedgerEvent }[];
};

export type CapitalReplayResult = {
  sources: Map<string, CapitalSourceState>;
  problems: CapitalProblem[];
};

function ensureSource(sources: Map<string, CapitalSourceState>, sourceId: string): CapitalSourceState {
  let state = sources.get(sourceId);
  if (!state) {
    state = {
      sourceId,
      cashRial: 0n,
      positions: new Map(),
      byAccount: new Map(),
      realizedPnlRial: 0n,
      depositsRial: 0n,
      withdrawalsRial: 0n,
      dividendsRial: 0n,
      cashFlows: [],
      events: [],
    };
    sources.set(sourceId, state);
  }
  return state;
}

function ensureAccountState(source: CapitalSourceState, accountId: string): SourceAccountState {
  let acc = source.byAccount.get(accountId);
  if (!acc) {
    acc = {
      accountId,
      cashRial: 0n,
      positions: new Map(),
      realizedPnlRial: 0n,
      depositsRial: 0n,
      withdrawalsRial: 0n,
      dividendsRial: 0n,
    };
    source.byAccount.set(accountId, acc);
  }
  return acc;
}

function addPosition(map: Map<string, Position>, insCode: string, quantity: bigint, costRial: bigint) {
  const current = map.get(insCode) ?? { quantity: 0n, costRial: 0n };
  map.set(insCode, { quantity: current.quantity + quantity, costRial: current.costRial + costRial });
}

function removePosition(map: Map<string, Position>, insCode: string, quantity: bigint): { ok: true; removedCost: bigint } | { ok: false } {
  const held = map.get(insCode);
  if (!held || held.quantity < quantity) return { ok: false };
  const removedCost = quantity === held.quantity ? held.costRial : (held.costRial * quantity) / held.quantity;
  if (quantity === held.quantity) map.delete(insCode);
  else map.set(insCode, { quantity: held.quantity - quantity, costRial: held.costRial - removedCost });
  return { ok: true, removedCost };
}

function resolveQuantitySlices(
  entryId: string,
  totalQuantity: bigint,
  slices: CapitalAllocationSlice[],
  problems: CapitalProblem[],
): { sourceId: string; quantity: bigint }[] {
  const allocated = slices.filter((slice) => slice.quantity !== null && slice.quantity > 0n);
  const sum = allocated.reduce((acc, slice) => acc + slice.quantity!, 0n);
  if (sum > totalQuantity) {
    problems.push({ entryId, sourceId: allocated[0]?.capitalSourceId ?? UNALLOCATED_SOURCE, code: "allocation_exceeds_entry" });
    return [{ sourceId: UNALLOCATED_SOURCE, quantity: totalQuantity }];
  }
  const result = allocated.map((slice) => ({ sourceId: slice.capitalSourceId, quantity: slice.quantity! }));
  if (sum < totalQuantity) result.push({ sourceId: UNALLOCATED_SOURCE, quantity: totalQuantity - sum });
  return result;
}

function resolveAmountSlices(
  entryId: string,
  totalAmount: bigint,
  slices: CapitalAllocationSlice[],
  problems: CapitalProblem[],
): { sourceId: string; amountRial: bigint }[] {
  const allocated = slices.filter((slice) => slice.amountRial !== null && slice.amountRial > 0n);
  const sum = allocated.reduce((acc, slice) => acc + slice.amountRial!, 0n);
  if (sum > totalAmount) {
    problems.push({ entryId, sourceId: allocated[0]?.capitalSourceId ?? UNALLOCATED_SOURCE, code: "allocation_exceeds_entry" });
    return [{ sourceId: UNALLOCATED_SOURCE, amountRial: totalAmount }];
  }
  const result = allocated.map((slice) => ({ sourceId: slice.capitalSourceId, amountRial: slice.amountRial! }));
  if (sum < totalAmount) result.push({ sourceId: UNALLOCATED_SOURCE, amountRial: totalAmount - sum });
  return result;
}

function findReversedReallocations(reallocations: CapitalReallocationEvent[], problems: CapitalProblem[]) {
  const seen = new Map<string, CapitalReallocationEvent>();
  const reversed = new Set<string>();
  for (const item of reallocations) {
    if (item.reversesId) {
      const target = seen.get(item.reversesId);
      if (!target) problems.push({ entryId: item.id, sourceId: UNALLOCATED_SOURCE, code: "reallocation_target_missing" });
      else if (target.reversesId) problems.push({ entryId: item.id, sourceId: UNALLOCATED_SOURCE, code: "reallocation_cannot_reverse_reversal" });
      else if (reversed.has(target.id)) problems.push({ entryId: item.id, sourceId: UNALLOCATED_SOURCE, code: "reallocation_already_reversed" });
      else reversed.add(target.id);
    }
    seen.set(item.id, item);
  }
  return reversed;
}

/**
 * Pure sub-ledger replay across all capital sources (plus the implicit unallocated bucket).
 * Preserves exact reconciliation: the sum across all sources in an account matches `replay()` to the single rial.
 */
export function replayCapital(
  entries: CapitalLedgerEntry[],
  allocations: CapitalAllocationSlice[],
  reallocations: CapitalReallocationEvent[] = [],
): CapitalReplayResult {
  const problems: CapitalProblem[] = [];
  const sources = new Map<string, CapitalSourceState>();

  const allocationsByEntry = new Map<string, CapitalAllocationSlice[]>();
  for (const slice of allocations) {
    const list = allocationsByEntry.get(slice.ledgerEntryId) ?? [];
    list.push(slice);
    allocationsByEntry.set(slice.ledgerEntryId, list);
  }

  // Find reversed ledger entries per account.
  const reversedLedger = new Set<string>();
  const seenLedger = new Set<string>();
  const sortedEntries = entries.toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  for (const item of sortedEntries) {
    if (item.event.kind === "reversal" && seenLedger.has(item.event.reversesEntryId)) {
      reversedLedger.add(item.event.reversesEntryId);
    }
    seenLedger.add(item.id);
  }

  const sortedReallocs = reallocations.toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  const reversedReallocs = findReversedReallocations(sortedReallocs, problems);

  // Detect matched inter-account transfers across the whole set of active entries.
  const outTransferGroups = new Set<string>();
  const inTransferGroups = new Set<string>();
  for (const item of sortedEntries) {
    if (item.event.kind === "reversal" || reversedLedger.has(item.id)) continue;
    if (item.event.kind === "transfer_out" && item.event.transferGroupId) outTransferGroups.add(item.event.transferGroupId);
    if (item.event.kind === "transfer_in" && item.event.transferGroupId) inTransferGroups.add(item.event.transferGroupId);
  }
  const matchedTransferGroups = new Set([...outTransferGroups].filter((id) => inTransferGroups.has(id)));

  // Store exact per-source removed cost for share transfer_out so transfer_in receives the exact same cost basis.
  const transferredShareCosts = new Map<string, Map<string, bigint>>();

  type TimelineItem =
    | { order: 0; date: string; seq: number; kind: "ledger"; item: CapitalLedgerEntry }
    | { order: 1; date: string; seq: number; kind: "reallocation"; item: CapitalReallocationEvent };

  const timeline: TimelineItem[] = [
    ...sortedEntries
      .filter((item) => item.event.kind !== "reversal" && !reversedLedger.has(item.id))
      .map((item) => ({ order: 0 as const, date: item.date, seq: item.seq, kind: "ledger" as const, item })),
    ...sortedReallocs
      .filter((item) => !item.reversesId && !reversedReallocs.has(item.id))
      .map((item) => ({ order: 1 as const, date: item.date, seq: item.seq, kind: "reallocation" as const, item })),
  ].toSorted((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.seq - b.seq);

  for (const node of timeline) {
    if (node.kind === "reallocation") {
      const rel = node.item;
      const fromId = rel.fromSourceId ?? UNALLOCATED_SOURCE;
      const toId = rel.toSourceId ?? UNALLOCATED_SOURCE;
      const fromSrc = ensureSource(sources, fromId);
      const toSrc = ensureSource(sources, toId);
      const fromAcc = ensureAccountState(fromSrc, rel.accountId);
      const toAcc = ensureAccountState(toSrc, rel.accountId);

      if (rel.insCode && rel.quantity) {
        const removed = removePosition(fromAcc.positions, rel.insCode, rel.quantity);
        if (!removed.ok) {
          problems.push({ entryId: rel.id, sourceId: fromId, code: "source_insufficient_quantity" });
          continue;
        }
        addPosition(toAcc.positions, rel.insCode, rel.quantity, removed.removedCost);
        const avgPrice = averagePriceRial({ quantity: rel.quantity, costRial: removed.removedCost }, rel.insCode);
        fromSrc.cashFlows.push({
          date: rel.date,
          accountId: rel.accountId,
          entryId: rel.id,
          kind: "reallocation_out",
          amountRial: -removed.removedCost,
          insCode: rel.insCode,
          quantity: rel.quantity,
          note: rel.note,
        });
        toSrc.cashFlows.push({
          date: rel.date,
          accountId: rel.accountId,
          entryId: rel.id,
          kind: "reallocation_in",
          amountRial: removed.removedCost,
          insCode: rel.insCode,
          quantity: rel.quantity,
          note: rel.note,
        });
        fromSrc.events.push({
          date: rel.date,
          event: { id: `${rel.id}:out`, kind: "transfer_out", insCode: rel.insCode, quantity: rel.quantity },
        });
        toSrc.events.push({
          date: rel.date,
          event: {
            id: `${rel.id}:in`,
            kind: "transfer_in",
            insCode: rel.insCode,
            quantity: rel.quantity,
            priceRial: avgPrice,
            amountRial: removed.removedCost,
          },
        });
      } else if (rel.amountRial) {
        fromAcc.cashRial -= rel.amountRial;
        toAcc.cashRial += rel.amountRial;
        fromSrc.cashFlows.push({
          date: rel.date,
          accountId: rel.accountId,
          entryId: rel.id,
          kind: "reallocation_out",
          amountRial: -rel.amountRial,
          note: rel.note,
        });
        toSrc.cashFlows.push({
          date: rel.date,
          accountId: rel.accountId,
          entryId: rel.id,
          kind: "reallocation_in",
          amountRial: rel.amountRial,
          note: rel.note,
        });
        fromSrc.events.push({ date: rel.date, event: { id: `${rel.id}:out`, kind: "withdrawal", amountRial: rel.amountRial } });
        toSrc.events.push({ date: rel.date, event: { id: `${rel.id}:in`, kind: "deposit", amountRial: rel.amountRial } });
      }
      continue;
    }

    const row = node.item;
    const event = row.event;
    const entrySlices = allocationsByEntry.get(row.id) ?? [];

    switch (event.kind) {
      case "opening_cash": {
        const parts = resolveAmountSlices(row.id, event.amountRial, entrySlices, problems);
        for (const part of parts) {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          acc.cashRial += part.amountRial;
          acc.depositsRial += part.amountRial;
          src.cashFlows.push({
            date: row.date,
            accountId: row.accountId,
            entryId: row.id,
            kind: "opening_cash",
            amountRial: part.amountRial,
            note: row.note,
          });
          src.events.push({ date: row.date, event: { id: `${row.id}:${part.sourceId}`, kind: "opening_cash", amountRial: part.amountRial } });
        }
        break;
      }
      case "deposit": {
        const parts = resolveAmountSlices(row.id, event.amountRial, entrySlices, problems);
        for (const part of parts) {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          acc.cashRial += part.amountRial;
          acc.depositsRial += part.amountRial;
          src.cashFlows.push({
            date: row.date,
            accountId: row.accountId,
            entryId: row.id,
            kind: "deposit",
            amountRial: part.amountRial,
            note: row.note,
          });
          src.events.push({ date: row.date, event: { id: `${row.id}:${part.sourceId}`, kind: "deposit", amountRial: part.amountRial } });
        }
        break;
      }
      case "withdrawal": {
        const parts = resolveAmountSlices(row.id, event.amountRial, entrySlices, problems);
        for (const part of parts) {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          acc.cashRial -= part.amountRial;
          acc.withdrawalsRial += part.amountRial;
          src.cashFlows.push({
            date: row.date,
            accountId: row.accountId,
            entryId: row.id,
            kind: "withdrawal",
            amountRial: -part.amountRial,
            note: row.note,
          });
          src.events.push({ date: row.date, event: { id: `${row.id}:${part.sourceId}`, kind: "withdrawal", amountRial: part.amountRial } });
        }
        break;
      }
      case "dividend": {
        const parts = resolveAmountSlices(row.id, event.amountRial, entrySlices, problems);
        for (const part of parts) {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          acc.cashRial += part.amountRial;
          acc.dividendsRial += part.amountRial;
          src.events.push({
            date: row.date,
            event: { id: `${row.id}:${part.sourceId}`, kind: "dividend", insCode: event.insCode, amountRial: part.amountRial },
          });
        }
        break;
      }
      case "opening_position": {
        const parts = resolveQuantitySlices(row.id, event.quantity, entrySlices, problems);
        const totalCost = event.costRial ?? tradeValueRial(event.quantity, event.priceRial, event.insCode);
        const costs = distributeBigInt(
          totalCost,
          parts.map((part) => part.quantity),
        );
        parts.forEach((part, idx) => {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          const sliceCost = costs[idx];
          addPosition(acc.positions, event.insCode, part.quantity, sliceCost);
          acc.depositsRial += sliceCost;
          src.cashFlows.push({
            date: row.date,
            accountId: row.accountId,
            entryId: row.id,
            kind: "opening_position",
            amountRial: sliceCost,
            insCode: event.insCode,
            quantity: part.quantity,
            note: row.note,
          });
          src.events.push({
            date: row.date,
            event: {
              id: `${row.id}:${part.sourceId}`,
              kind: "opening_position",
              insCode: event.insCode,
              quantity: part.quantity,
              priceRial: event.priceRial,
              costRial: sliceCost,
            },
          });
        });
        break;
      }
      case "buy": {
        const parts = resolveQuantitySlices(row.id, event.quantity, entrySlices, problems);
        const fees = distributeBigInt(
          event.feeRial,
          parts.map((part) => part.quantity),
        );
        parts.forEach((part, idx) => {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          const sliceFee = fees[idx];
          const cost = tradeValueRial(part.quantity, event.priceRial, event.insCode) + sliceFee;
          addPosition(acc.positions, event.insCode, part.quantity, cost);
          acc.cashRial -= cost;
          src.events.push({
            date: row.date,
            event: {
              id: `${row.id}:${part.sourceId}`,
              kind: "buy",
              insCode: event.insCode,
              quantity: part.quantity,
              priceRial: event.priceRial,
              feeRial: sliceFee,
            },
          });
        });
        break;
      }
      case "sell": {
        const parts = resolveQuantitySlices(row.id, event.quantity, entrySlices, problems);
        const weights = parts.map((part) => part.quantity);
        const fees = distributeBigInt(event.feeRial, weights);
        const taxes = distributeBigInt(event.taxRial, weights);
        parts.forEach((part, idx) => {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          const removed = removePosition(acc.positions, event.insCode, part.quantity);
          if (!removed.ok) {
            problems.push({ entryId: row.id, sourceId: part.sourceId, code: "source_insufficient_quantity" });
            return;
          }
          const proceeds = tradeValueRial(part.quantity, event.priceRial, event.insCode) - fees[idx] - taxes[idx];
          acc.realizedPnlRial += proceeds - removed.removedCost;
          acc.cashRial += proceeds;
          src.events.push({
            date: row.date,
            event: {
              id: `${row.id}:${part.sourceId}`,
              kind: "sell",
              insCode: event.insCode,
              quantity: part.quantity,
              priceRial: event.priceRial,
              feeRial: fees[idx],
              taxRial: taxes[idx],
            },
          });
        });
        break;
      }
      case "bonus_issue": {
        const parts = resolveQuantitySlices(row.id, event.quantity, entrySlices, problems);
        for (const part of parts) {
          const src = ensureSource(sources, part.sourceId);
          const acc = ensureAccountState(src, row.accountId);
          addPosition(acc.positions, event.insCode, part.quantity, 0n);
          src.events.push({
            date: row.date,
            event: { id: `${row.id}:${part.sourceId}`, kind: "bonus_issue", insCode: event.insCode, quantity: part.quantity },
          });
        }
        break;
      }
      case "transfer_out": {
        const isMatched = Boolean(event.transferGroupId && matchedTransferGroups.has(event.transferGroupId));
        if (event.insCode && event.quantity) {
          const parts = resolveQuantitySlices(row.id, event.quantity, entrySlices, problems);
          const groupCosts = new Map<string, bigint>();
          for (const part of parts) {
            const src = ensureSource(sources, part.sourceId);
            const acc = ensureAccountState(src, row.accountId);
            const removed = removePosition(acc.positions, event.insCode, part.quantity);
            if (!removed.ok) {
              problems.push({ entryId: row.id, sourceId: part.sourceId, code: "source_insufficient_quantity" });
              continue;
            }
            groupCosts.set(part.sourceId, removed.removedCost);
            if (!isMatched) {
              src.cashFlows.push({
                date: row.date,
                accountId: row.accountId,
                entryId: row.id,
                kind: "transfer_out",
                amountRial: -removed.removedCost,
                insCode: event.insCode,
                quantity: part.quantity,
                note: row.note,
              });
            }
            src.events.push({
              date: row.date,
              event: {
                id: `${row.id}:${part.sourceId}`,
                kind: "transfer_out",
                transferGroupId: event.transferGroupId,
                insCode: event.insCode,
                quantity: part.quantity,
              },
            });
          }
          if (event.transferGroupId) transferredShareCosts.set(event.transferGroupId, groupCosts);
        } else if (event.amountRial !== undefined) {
          const parts = resolveAmountSlices(row.id, event.amountRial, entrySlices, problems);
          for (const part of parts) {
            const src = ensureSource(sources, part.sourceId);
            const acc = ensureAccountState(src, row.accountId);
            acc.cashRial -= part.amountRial;
            if (!isMatched) {
              src.cashFlows.push({
                date: row.date,
                accountId: row.accountId,
                entryId: row.id,
                kind: "transfer_out",
                amountRial: -part.amountRial,
                note: row.note,
              });
            }
            src.events.push({
              date: row.date,
              event: {
                id: `${row.id}:${part.sourceId}`,
                kind: "transfer_out",
                transferGroupId: event.transferGroupId,
                amountRial: part.amountRial,
              },
            });
          }
        }
        break;
      }
      case "transfer_in": {
        const isMatched = Boolean(event.transferGroupId && matchedTransferGroups.has(event.transferGroupId));
        if (event.insCode && event.quantity) {
          const parts = resolveQuantitySlices(row.id, event.quantity, entrySlices, problems);
          const matchedCosts = event.transferGroupId ? transferredShareCosts.get(event.transferGroupId) : undefined;
          const totalCost = event.amountRial ?? tradeValueRial(event.quantity, event.priceRial ?? 0n, event.insCode);
          const fallbackCosts = distributeBigInt(
            totalCost,
            parts.map((part) => part.quantity),
          );
          parts.forEach((part, idx) => {
            const src = ensureSource(sources, part.sourceId);
            const acc = ensureAccountState(src, row.accountId);
            const sliceCost = matchedCosts?.get(part.sourceId) ?? fallbackCosts[idx];
            addPosition(acc.positions, event.insCode!, part.quantity, sliceCost);
            if (!isMatched) {
              src.cashFlows.push({
                date: row.date,
                accountId: row.accountId,
                entryId: row.id,
                kind: "transfer_in",
                amountRial: sliceCost,
                insCode: event.insCode,
                quantity: part.quantity,
                note: row.note,
              });
            }
            src.events.push({
              date: row.date,
              event: {
                id: `${row.id}:${part.sourceId}`,
                kind: "transfer_in",
                transferGroupId: event.transferGroupId,
                insCode: event.insCode,
                quantity: part.quantity,
                priceRial: event.priceRial,
                amountRial: sliceCost,
              },
            });
          });
        } else if (event.amountRial !== undefined) {
          const parts = resolveAmountSlices(row.id, event.amountRial, entrySlices, problems);
          for (const part of parts) {
            const src = ensureSource(sources, part.sourceId);
            const acc = ensureAccountState(src, row.accountId);
            acc.cashRial += part.amountRial;
            if (!isMatched) {
              src.cashFlows.push({
                date: row.date,
                accountId: row.accountId,
                entryId: row.id,
                kind: "transfer_in",
                amountRial: part.amountRial,
                note: row.note,
              });
            }
            src.events.push({
              date: row.date,
              event: {
                id: `${row.id}:${part.sourceId}`,
                kind: "transfer_in",
                transferGroupId: event.transferGroupId,
                amountRial: part.amountRial,
              },
            });
          }
        }
        break;
      }
      case "reversal":
        break;
    }
  }

  // Aggregate per-account states into each source's consolidated totals.
  for (const src of sources.values()) {
    for (const acc of src.byAccount.values()) {
      src.cashRial += acc.cashRial;
      src.realizedPnlRial += acc.realizedPnlRial;
      src.depositsRial += acc.depositsRial;
      src.withdrawalsRial += acc.withdrawalsRial;
      src.dividendsRial += acc.dividendsRial;
      for (const [insCode, pos] of acc.positions) {
        addPosition(src.positions, insCode, pos.quantity, pos.costRial);
      }
    }
  }

  return { sources, problems };
}

/**
 * Computes proportional allocation slices for a dividend or bonus issue on `insCode` in `accountId`
 * based on each named capital source's holding on `asOfDate`.
 */
export function computeProportionalAllocation(
  entries: CapitalLedgerEntry[],
  allocations: CapitalAllocationSlice[],
  reallocations: CapitalReallocationEvent[],
  accountId: string,
  insCode: string,
  asOfDate: string,
  total: bigint,
): { capitalSourceId: string; share: bigint }[] {
  const upToDateEntries = entries.filter((entry) => entry.accountId === accountId && entry.date <= asOfDate);
  const upToDateReallocs = reallocations.filter((rel) => rel.accountId === accountId && rel.date <= asOfDate);
  const state = replayCapital(upToDateEntries, allocations, upToDateReallocs);

  const holders: { sourceId: string; quantity: bigint }[] = [];
  for (const [sourceId, src] of state.sources) {
    const qty = src.byAccount.get(accountId)?.positions.get(insCode)?.quantity ?? 0n;
    if (qty > 0n) holders.push({ sourceId, quantity: qty });
  }
  if (holders.length === 0) return [];

  const parts = distributeBigInt(
    total,
    holders.map((holder) => holder.quantity),
  );
  return holders
    .map((holder, idx) => ({ sourceId: holder.sourceId, share: parts[idx] }))
    .filter((item) => item.sourceId !== UNALLOCATED_SOURCE && item.share > 0n)
    .map((item) => ({ capitalSourceId: item.sourceId, share: item.share }));
}
