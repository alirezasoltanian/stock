import { averagePriceRial, replay, type LedgerEvent, type LedgerState, type Position } from "@/lib/ledger/engine";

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
    const base = { insCode, quantity: position.quantity, costRial: position.costRial, avgPriceRial: averagePriceRial(position) };
    if (price === null) {
      missingPrices.push(insCode);
      rows.push({ ...base, priceRial: null, marketValueRial: null, liquidationValueRial: null, unrealizedPnlRial: null });
      continue;
    }
    const marketValue = position.quantity * price;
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

const EXTERNAL_FLOWS = new Set(["opening_position", "opening_cash", "deposit", "withdrawal"]);

function externalFlow(event: LedgerEvent, closeOnDay: (insCode: string) => bigint | undefined) {
  switch (event.kind) {
    case "opening_cash":
    case "deposit":
      return event.amountRial;
    case "withdrawal":
      return -event.amountRial;
    case "opening_position":
      return event.quantity * (closeOnDay(event.insCode) ?? event.priceRial);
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
 */
export function dailyPerformance(
  entries: { date: string; event: LedgerEvent }[],
  closes: Map<string, Map<string, bigint>>,
  dates: string[],
): PerformanceDay[] {
  const sorted = [...entries].toSorted((a, b) => a.date.localeCompare(b.date));
  const lastClose = new Map<string, bigint>();
  const series: PerformanceDay[] = [];
  let growth = 1;
  let previousWorth: bigint | null = null;

  for (const date of dates) {
    for (const [insCode, byDate] of closes) {
      const close = byDate.get(date);
      if (close !== undefined) lastClose.set(insCode, close);
    }

    const todays = sorted.filter((entry) => entry.date === date);
    const flowRial = todays
      .filter((entry) => EXTERNAL_FLOWS.has(entry.event.kind))
      .reduce((sum, entry) => sum + externalFlow(entry.event, (insCode) => lastClose.get(insCode)), 0n);

    const state = replay(sorted.filter((entry) => entry.date <= date).map((entry) => entry.event));
    let netWorthRial = state.cashRial;
    for (const [insCode, position] of state.positions) {
      netWorthRial += position.quantity * (lastClose.get(insCode) ?? position.costRial / position.quantity);
    }

    if (previousWorth !== null && previousWorth > 0n) {
      growth *= Number(netWorthRial - flowRial) / Number(previousWorth);
    }
    series.push({ date, netWorthRial, flowRial, cumulativeReturn: growth - 1 });
    previousWorth = netWorthRial;
  }
  return series;
}
