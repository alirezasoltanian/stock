/**
 * Pure ledger replay. Holdings, cost basis and cash are always derived from the
 * append-only list of entries (ADR 0001), using the broker's weighted average (ADR 0008).
 * All money is in integer rials.
 */

import { averageUnitPriceRial, tradeValueRial } from "@/lib/quantity";

type Base = { id: string };

export type LedgerEvent = Base &
  (
    | {
        kind: "opening_position";
        insCode: string;
        quantity: bigint;
        /** Average per share, rounded; shown to people. */
        priceRial: bigint;
        /** Exact total cost when the broker reports an average with decimals. */
        costRial?: bigint;
      }
    | { kind: "opening_cash"; amountRial: bigint }
    | { kind: "buy"; insCode: string; quantity: bigint; priceRial: bigint; feeRial: bigint }
    | { kind: "sell"; insCode: string; quantity: bigint; priceRial: bigint; feeRial: bigint; taxRial: bigint }
    | { kind: "deposit"; amountRial: bigint }
    | { kind: "withdrawal"; amountRial: bigint }
    | { kind: "dividend"; insCode?: string; amountRial: bigint }
    | { kind: "bonus_issue"; insCode: string; quantity: bigint }
    | { kind: "transfer_out"; transferGroupId?: string; insCode?: string; quantity?: bigint; amountRial?: bigint }
    | {
        kind: "transfer_in";
        transferGroupId?: string;
        insCode?: string;
        quantity?: bigint;
        priceRial?: bigint;
        /** Exact transferred cost for share transfers, or cash amount for cash transfers. */
        amountRial?: bigint;
      }
    | { kind: "reversal"; reversesEntryId: string }
  );

export type Position = { quantity: bigint; costRial: bigint };

export type LedgerProblemCode =
  | "insufficient_quantity"
  | "reversal_target_missing"
  | "already_reversed"
  | "cannot_reverse_reversal";

export type LedgerProblem = { entryId: string; code: LedgerProblemCode };

export type LedgerState = {
  positions: Map<string, Position>;
  cashRial: bigint;
  realizedPnlRial: bigint;
  /** Entries that were not applied, with the reason. */
  problems: LedgerProblem[];
};

/** Average price per whole unit, rounded half up to a whole rial. */
export function averagePriceRial(position: Position, insCode?: string | null) {
  return averageUnitPriceRial(position.costRial, position.quantity, insCode);
}

function findReversals(events: LedgerEvent[], problems: LedgerProblem[]) {
  const seen = new Map<string, LedgerEvent>();
  const reversed = new Set<string>();

  for (const event of events) {
    if (event.kind === "reversal") {
      const target = seen.get(event.reversesEntryId);
      if (!target) problems.push({ entryId: event.id, code: "reversal_target_missing" });
      else if (target.kind === "reversal") problems.push({ entryId: event.id, code: "cannot_reverse_reversal" });
      else if (reversed.has(target.id)) problems.push({ entryId: event.id, code: "already_reversed" });
      else reversed.add(target.id);
    }
    seen.set(event.id, event);
  }
  return reversed;
}

export function replay(events: LedgerEvent[]): LedgerState {
  const problems: LedgerProblem[] = [];
  const reversed = findReversals(events, problems);
  const positions = new Map<string, Position>();
  let cashRial = 0n;
  let realizedPnlRial = 0n;

  const add = (insCode: string, quantity: bigint, costRial: bigint) => {
    const current = positions.get(insCode) ?? { quantity: 0n, costRial: 0n };
    positions.set(insCode, { quantity: current.quantity + quantity, costRial: current.costRial + costRial });
  };

  for (const event of events) {
    if (event.kind === "reversal" || reversed.has(event.id)) continue;

    switch (event.kind) {
      case "opening_position":
        add(event.insCode, event.quantity, event.costRial ?? tradeValueRial(event.quantity, event.priceRial, event.insCode));
        break;
      case "opening_cash":
      case "deposit":
      case "dividend":
        cashRial += event.amountRial;
        break;
      case "withdrawal":
        cashRial -= event.amountRial;
        break;
      case "buy": {
        const cost = tradeValueRial(event.quantity, event.priceRial, event.insCode) + event.feeRial;
        add(event.insCode, event.quantity, cost);
        cashRial -= cost;
        break;
      }
      case "bonus_issue":
        add(event.insCode, event.quantity, 0n);
        break;
      case "transfer_out": {
        if (event.insCode && event.quantity) {
          const held = positions.get(event.insCode);
          if (!held || held.quantity < event.quantity) {
            problems.push({ entryId: event.id, code: "insufficient_quantity" });
            break;
          }
          const removedCost =
            event.quantity === held.quantity ? held.costRial : (held.costRial * event.quantity) / held.quantity;
          if (event.quantity === held.quantity) positions.delete(event.insCode);
          else positions.set(event.insCode, { quantity: held.quantity - event.quantity, costRial: held.costRial - removedCost });
        } else if (event.amountRial !== undefined) {
          cashRial -= event.amountRial;
        }
        break;
      }
      case "transfer_in": {
        if (event.insCode && event.quantity) {
          const cost = event.amountRial ?? tradeValueRial(event.quantity, event.priceRial ?? 0n, event.insCode);
          add(event.insCode, event.quantity, cost);
        } else if (event.amountRial !== undefined) {
          cashRial += event.amountRial;
        }
        break;
      }
      case "sell": {
        const held = positions.get(event.insCode);
        if (!held || held.quantity < event.quantity) {
          problems.push({ entryId: event.id, code: "insufficient_quantity" });
          break;
        }
        const removedCost =
          event.quantity === held.quantity ? held.costRial : (held.costRial * event.quantity) / held.quantity;
        const proceeds = tradeValueRial(event.quantity, event.priceRial, event.insCode) - event.feeRial - event.taxRial;
        realizedPnlRial += proceeds - removedCost;
        cashRial += proceeds;
        if (event.quantity === held.quantity) positions.delete(event.insCode);
        else positions.set(event.insCode, { quantity: held.quantity - event.quantity, costRial: held.costRial - removedCost });
        break;
      }
    }
  }

  return { positions, cashRial, realizedPnlRial, problems };
}
