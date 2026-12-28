import { describe, expect, it } from "vitest";

import { replay } from "@/lib/ledger/engine";

import { consolidate, dailyPerformance, valueHoldings } from "./valuation";

const FOLAD = "F";
const KHODRO = "K";
const onePercentSellCost = (_insCode: string, value: bigint) => value / 100n;

describe("consolidating accounts", () => {
  it("merges the same instrument held at two brokers into one weighted-average row", () => {
    const mofid = replay([{ id: "1", kind: "opening_position", insCode: FOLAD, quantity: 1000n, priceRial: 4000n }]);
    const agah = replay([
      { id: "2", kind: "opening_position", insCode: FOLAD, quantity: 3000n, priceRial: 6000n },
      { id: "3", kind: "opening_cash", amountRial: 500n },
    ]);
    const merged = consolidate([mofid, agah]);
    expect(merged.positions.get(FOLAD)).toEqual({ quantity: 4000n, costRial: 22_000_000n });
    expect(merged.cashRial).toBe(500n);
  });
});

describe("valuing holdings", () => {
  it("values each holding at the closing price, net of what selling would cost", () => {
    const state = replay([
      { id: "1", kind: "opening_position", insCode: FOLAD, quantity: 1000n, priceRial: 4000n },
      { id: "2", kind: "opening_position", insCode: KHODRO, quantity: 500n, priceRial: 2000n },
      { id: "3", kind: "opening_cash", amountRial: 1_000_000n },
    ]);
    const prices = new Map([
      [FOLAD, 5000n],
      [KHODRO, 2000n],
    ]);
    // 1% sell cost keeps the arithmetic readable.
    const result = valueHoldings(state, prices, onePercentSellCost);

    expect(result.rows[0]).toMatchObject({
      insCode: FOLAD,
      quantity: 1000n,
      avgPriceRial: 4000n,
      priceRial: 5000n,
      marketValueRial: 5_000_000n,
      liquidationValueRial: 4_950_000n,
      unrealizedPnlRial: 950_000n,
    });
    expect(result.totals).toEqual({
      costRial: 5_000_000n,
      marketValueRial: 6_000_000n,
      liquidationValueRial: 5_940_000n,
      cashRial: 1_000_000n,
      netWorthRial: 6_940_000n,
      unrealizedPnlRial: 940_000n,
      missingPrices: [],
    });
  });

  it("lists holdings it could not price instead of valuing them at zero silently", () => {
    const state = replay([{ id: "1", kind: "opening_position", insCode: FOLAD, quantity: 10n, priceRial: 1n }]);
    const result = valueHoldings(state, new Map(), () => 0n);
    expect(result.totals.missingPrices).toEqual([FOLAD]);
    expect(result.rows[0].priceRial).toBeNull();
  });
});

describe("daily performance", () => {
  const entries = [
    { date: "2026-11-01", event: { id: "1", kind: "opening_position" as const, insCode: FOLAD, quantity: 100n, priceRial: 1000n } },
    { date: "2026-11-01", event: { id: "2", kind: "opening_cash" as const, amountRial: 100_000n } },
    { date: "2026-11-03", event: { id: "3", kind: "deposit" as const, amountRial: 200_000n } },
  ];
  const closes = new Map([
    [
      FOLAD,
      new Map([
        ["2026-11-01", 1000n],
        ["2026-11-02", 1100n],
        // no trade on 11-03: carry the last close forward
        ["2026-11-04", 1210n],
      ]),
    ],
  ]);

  it("does not count deposits as returns", () => {
    const series = dailyPerformance(entries, closes, ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"]);
    expect(series.map((day) => day.netWorthRial)).toEqual([200_000n, 210_000n, 410_000n, 421_000n]);
    // Day 2: +5%. Day 3: flat (the 200k is a deposit). Day 4: 421/410.
    expect(series[1].cumulativeReturn).toBeCloseTo(0.05, 10);
    expect(series[2].cumulativeReturn).toBeCloseTo(0.05, 10);
    expect(series[3].cumulativeReturn).toBeCloseTo(1.05 * (421 / 410) - 1, 10);
  });

  it("includes non-trading cash flow dates and carries the prior close into a holiday opening", () => {
    const prices = new Map([[FOLAD, new Map([["2026-10-31", 2000n], ["2026-11-04", 2100n]])]]);
    const series = dailyPerformance(entries, prices, ["2026-11-01", "2026-11-04"]);
    expect(series.map(day => day.netWorthRial)).toEqual([300_000n, 500_000n, 510_000n]);
    expect(series.at(-1)?.cumulativeReturn).toBeCloseTo(0.02, 10);
  });

  it("withholds returns without an opening price even when cost and later closes exist", () => {
    const prices = new Map([[FOLAD, new Map([["2026-11-04", 2100n]])]]);
    expect(dailyPerformance(entries, prices, ["2026-11-01", "2026-11-04"])).toEqual([]);
  });
});
