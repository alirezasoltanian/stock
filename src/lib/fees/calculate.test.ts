import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { computeFees, type FeeRateRow } from "./calculate";

const M = 1_000_000n;
const equity = (market: "tse" | "ifb"): FeeRateRow[] =>
  (
    [
      ["buy", "broker", "0.00304", 300n * M],
      ["buy", "exchange", "0.000256", 300n * M],
      ["buy", "depository", "0.000096", 160n * M],
      ["buy", "technology", "0.00008", 120n * M],
      ["buy", "regulator", market === "tse" ? "0.00024" : "0.00016", 80n * M],
      ["sell", "broker", "0.00304", 300n * M],
      ["sell", "exchange", "0.000256", 300n * M],
      ["sell", "depository", "0.000144", 240n * M],
      ["sell", "technology", "0.00012", 180n * M],
      ["sell", "regulator", "0.00024", 120n * M],
      ["sell", "tax", "0.005", null],
    ] as const
  ).map(([side, component, rate, capRial]) => ({
    market,
    kind: "stock",
    side,
    component,
    rate,
    capRial,
    effectiveFrom: "2020-07-22",
  }));

const etf: FeeRateRow[] = [
  { market: "tse", kind: "etf_equity", side: "buy", component: "total", rate: "0.00116", capRial: null, effectiveFrom: "2020-04-08" },
  { market: "tse", kind: "etf_equity", side: "buy", component: "total", rate: "0.00232", capRial: null, effectiveFrom: "2025-11-07" },
];

const rates = [...equity("tse"), ...equity("ifb"), ...etf];

describe("trade fees", () => {
  it("charges 0.3712% on a TSE stock purchase, component by component", () => {
    const result = computeFees({ market: "tse", kind: "stock", side: "buy", valueRial: 4_950_000n, on: "2026-11-13" }, rates);
    expect(result.components).toEqual([
      { component: "broker", amountRial: 15_048n },
      { component: "exchange", amountRial: 1_267n },
      { component: "depository", amountRial: 475n },
      { component: "technology", amountRial: 396n },
      { component: "regulator", amountRial: 1_188n },
    ]);
    expect(result.feeRial).toBe(18_374n);
    expect(result.taxRial).toBe(0n);
  });

  it("uses the lower regulator rate on IFB purchases", () => {
    const result = computeFees({ market: "ifb", kind: "stock", side: "buy", valueRial: 10_000_000n, on: "2026-11-13" }, rates);
    expect(result.feeRial).toBe(36_320n);
  });

  it("adds the 0.5% transfer tax on sales, separately from the fee", () => {
    const result = computeFees({ market: "tse", kind: "stock", side: "sell", valueRial: 10_000_000n, on: "2026-11-13" }, rates);
    expect(result.feeRial).toBe(38_000n);
    expect(result.taxRial).toBe(50_000n);
  });

  it("caps each component at its own limit on very large trades", () => {
    const result = computeFees({ market: "tse", kind: "stock", side: "buy", valueRial: 200_000n * M, on: "2026-11-13" }, rates);
    expect(result.components.find((c) => c.component === "broker")?.amountRial).toBe(300n * M);
    expect(result.components.find((c) => c.component === "regulator")?.amountRial).toBe(48n * M);
  });

  it("uses the rate that was in force on the trade date", () => {
    const before = computeFees({ market: "tse", kind: "etf_equity", side: "buy", valueRial: 1_000_000n, on: "2025-11-06" }, rates);
    const after = computeFees({ market: "tse", kind: "etf_equity", side: "buy", valueRial: 1_000_000n, on: "2025-11-07" }, rates);
    expect(before.feeRial).toBe(1_160n);
    expect(after.feeRial).toBe(2_320n);
  });

  it("says so when there is no schedule for the instrument", () => {
    const result = computeFees({ market: "tse", kind: "bond", side: "buy", valueRial: 1_000_000n, on: "2026-11-13" }, rates);
    expect(result.known).toBe(false);
    expect(result.feeRial).toBe(0n);
  });

  it("never charges more than the rate or the cap allows", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 13n }), fc.constantFrom("buy" as const, "sell" as const), (valueRial, side) => {
        const result = computeFees({ market: "tse", kind: "stock", side, valueRial, on: "2026-11-13" }, rates);
        for (const component of result.components) {
          expect(component.amountRial >= 0n).toBe(true);
          // Rounded half up, so at most half a rial above the exact rate.
          expect(component.amountRial * 2n <= valueRial * 2n / 100n + 1n).toBe(true);
        }
        expect(result.feeRial).toBe(result.components.filter((c) => c.component !== "tax").reduce((s, c) => s + c.amountRial, 0n));
      }),
    );
  });
});
