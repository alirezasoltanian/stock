import { averagePriceRial, replay, type LedgerEvent, type LedgerState, type Position } from "@/lib/ledger/engine";
import { tradeValueRial } from "@/lib/quantity";

/** Merges several accounts into one view: same instrument becomes one weighted-average row. */
export function consolidate(states: LedgerState[]) {
  const positions = new Map<string, Position>();
  let cashRial = 0n;
  let realizedPnlRial = 0n;
  for (const state of states) {
    cashRial += state.cashRial;
    realizedPnlRial += state.realizedPnlRial;
    for (const [insCode, position] of state.positions) {
      const current = positions.get(insCode) ?? { quantity: 0n, costRial: 0n };
      positions.set(insCode, {
        quantity: current.quantity + position.quantity,
        costRial: current.costRial + position.costRial,
      });
    }
  }
  return { positions, cashRial, realizedPnlRial };
}

export type HoldingRow = {
  insCode: string;
  quantity: bigint;
  costRial: bigint;
  avgPriceRial: bigint;
  priceRial: bigint | null;
  marketValueRial: bigint | null;
  /** Market value minus the fee and tax a sale would cost today. */
  liquidationValueRial: bigint | null;
  unrealizedPnlRial: bigint | null;
};

/**
 * Values holdings at the given prices. `sellCost` returns fee + tax for selling `value` of an instrument.
 * Holdings without a price are listed in `missingPrices` and left out of the totals.
 */
export function valueHoldings(
  state: { positions: Map<string, Position>; cashRial: bigint },
  prices: Map<string, bigint>,
  sellCost: (insCode: string, valueRial: bigint) => bigint,
) {
  const rows: HoldingRow[] = [];
  const missingPrices: string[] = [];
  let costRial = 0n;
  let marketValueRial = 0n;
  let liquidationValueRial = 0n;

  for (const [insCode, position] of state.positions) {
    const price = prices.get(insCode) ?? null;
    const base = { insCode, quantity: position.quantity, costRial: position.costRial, avgPriceRial: averagePriceRial(position, insCode) };
    if (price === null) {
      missingPrices.push(insCode);
      rows.push({ ...base, priceRial: null, marketValueRial: null, liquidationValueRial: null, unrealizedPnlRial: null });
      continue;
    }
    const marketValue = tradeValueRial(position.quantity, price, insCode);
    const liquidation = marketValue - sellCost(insCode, marketValue);
    costRial += position.costRial;
    marketValueRial += marketValue;
    liquidationValueRial += liquidation;
    rows.push({
      ...base,
      priceRial: price,
      marketValueRial: marketValue,
      liquidationValueRial: liquidation,
      unrealizedPnlRial: liquidation - position.costRial,
    });
  }

  rows.sort((a, b) => Number((b.marketValueRial ?? 0n) - (a.marketValueRial ?? 0n)));

  return {
    rows,
    totals: {
      costRial,
      marketValueRial,
      liquidationValueRial,
      cashRial: state.cashRial,
      netWorthRial: liquidationValueRial + state.cashRial,
      unrealizedPnlRial: liquidationValueRial - costRial,
      missingPrices,
    },
  };
}

const EXTERNAL_FLOWS = new Set(["opening_position", "opening_cash", "deposit", "withdrawal", "transfer_in", "transfer_out"]);

function externalFlow(event: LedgerEvent, closeOnDay: (insCode: string) => bigint) {
  switch (event.kind) {
    case "opening_cash":
    case "deposit":
      return event.amountRial;
    case "withdrawal":
      return -event.amountRial;
    case "opening_position":
      return tradeValueRial(event.quantity, closeOnDay(event.insCode), event.insCode);
    case "transfer_in":
      if (event.insCode && event.quantity) return tradeValueRial(event.quantity, closeOnDay(event.insCode), event.insCode);
      return event.amountRial ?? 0n;
    case "transfer_out":
      if (event.insCode && event.quantity) return -tradeValueRial(event.quantity, closeOnDay(event.insCode), event.insCode);
      return -(event.amountRial ?? 0n);
    default:
      return 0n;
  }
}

export type PerformanceDay = {
  date: string;
  /** Market value at close plus cash (gross of sell costs, so days compare cleanly). */
  netWorthRial: bigint;
  /** Money that came in or out from outside the portfolio that day. */
  flowRial: bigint;
  /** Time-weighted return since the first day: deposits and withdrawals do not count as performance. */
  cumulativeReturn: number;
};

/**
 * Daily net worth and time-weighted return over `dates` (sorted ISO dates).
 * `closes` maps instrument → date → close; missing days carry the last close forward.
 * Matched inter-account transfers inside `entries` are treated as internal (including in-transit days).
 */
export function dailyPerformance(
  entries: { date: string; event: LedgerEvent }[],
  closes: Map<string, Map<string, bigint>>,
  dates: string[],
): PerformanceDay[] {
  const sorted = [...entries].toSorted((a, b) => a.date.localeCompare(b.date));
  const reversed = new Set(sorted.flatMap((entry) => (entry.event.kind === "reversal" ? [entry.event.reversesEntryId] : [])));
  const active = sorted.filter((entry) => entry.event.kind !== "reversal" && !reversed.has(entry.event.id));

  // Identify internal transfers whose both legs are inside this scope.
  const outsByGroup = new Map<string, { date: string; event: Extract<LedgerEvent, { kind: "transfer_out" }> }>();
  const insByGroup = new Map<string, { date: string; event: Extract<LedgerEvent, { kind: "transfer_in" }> }>();
  for (const entry of active) {
    if (entry.event.kind === "transfer_out" && entry.event.transferGroupId) {
      outsByGroup.set(entry.event.transferGroupId, { date: entry.date, event: entry.event });
    } else if (entry.event.kind === "transfer_in" && entry.event.transferGroupId) {
      insByGroup.set(entry.event.transferGroupId, { date: entry.date, event: entry.event });
    }
  }
  const internalGroups = new Set<string>();
  const inTransitPairs: { outDate: string; inDate: string; outEvent: Extract<LedgerEvent, { kind: "transfer_out" }> }[] = [];
  for (const [groupId, outLeg] of outsByGroup) {
    const inLeg = insByGroup.get(groupId);
    if (inLeg) {
      internalGroups.add(groupId);
      if (outLeg.date < inLeg.date) {
        inTransitPairs.push({ outDate: outLeg.date, inDate: inLeg.date, outEvent: outLeg.event });
      }
    }
  }

  const lastClose = new Map<string, bigint>();
  const series: PerformanceDay[] = [];
  let growth = 1;
  let previousWorth: bigint | null = null;

  const first = dates[0];
  const end = dates.at(-1);
  if (!first || !end) return [];
  // Seed holiday openings with the last known close, never a future quote or acquisition cost.
  for (const [code, history] of closes) {
    let latest = "";
    for (const [day, price] of history) {
      if (day < first && day > latest && price > 0n) {
        latest = day;
        lastClose.set(code, price);
      }
    }
  }
  const calendar = new Set(dates);
  for (const { date } of active) if (date >= first && date <= end) calendar.add(date);
  for (const date of [...calendar].toSorted()) {
    for (const [insCode, byDate] of closes) {
      const close = byDate.get(date);
      if (close !== undefined && close > 0n) lastClose.set(insCode, close);
    }

    const todays = active.filter((entry) => entry.date === date);
    // An unpriced security flow would turn historical gains into new performance.
    for (const { event } of todays) {
      if ((event.kind === "opening_position" || event.kind === "transfer_in" || event.kind === "transfer_out")
        && event.insCode && event.quantity && !lastClose.has(event.insCode)) return [];
    }
    const flowRial = todays
      .filter((entry) => {
        if (!EXTERNAL_FLOWS.has(entry.event.kind)) return false;
        if (
          (entry.event.kind === "transfer_in" || entry.event.kind === "transfer_out") &&
          entry.event.transferGroupId &&
          internalGroups.has(entry.event.transferGroupId)
        ) {
          return false;
        }
        return true;
      })
      .reduce((sum, entry) => sum + externalFlow(entry.event, (insCode) => lastClose.get(insCode)!), 0n);

    const state = replay(sorted.filter((entry) => entry.date <= date).map((entry) => entry.event));
    let netWorthRial = state.cashRial;
    for (const [insCode, position] of state.positions) {
      const close = lastClose.get(insCode);
      if (close === undefined) return [];
      netWorthRial += tradeValueRial(position.quantity, close, insCode);
    }
    for (const pair of inTransitPairs) {
      if (pair.outDate <= date && date < pair.inDate) {
        if (pair.outEvent.insCode && pair.outEvent.quantity) {
          const close = lastClose.get(pair.outEvent.insCode);
          if (close === undefined) return [];
          netWorthRial += tradeValueRial(pair.outEvent.quantity, close, pair.outEvent.insCode);
        } else if (pair.outEvent.amountRial) {
          netWorthRial += pair.outEvent.amountRial;
        }
      }
    }

    if (previousWorth !== null && previousWorth > 0n) {
      growth *= Number(netWorthRial - flowRial) / Number(previousWorth);
    }
    series.push({ date, netWorthRial, flowRial, cumulativeReturn: growth - 1 });
    previousWorth = netWorthRial;
  }
  return series;
}
