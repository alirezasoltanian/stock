import { describe, expect, it } from "vitest";

import { distributeBigInt, xirr } from "./math";

describe("distributeBigInt", () => {
  it("preserves exact sum using largest remainder", () => {
    const parts = distributeBigInt(100n, [1n, 1n, 1n]);
    expect(parts).toEqual([34n, 33n, 33n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(100n);
  });

  it("handles weighted splits and zeros", () => {
    expect(distributeBigInt(1_000n, [600n, 400n])).toEqual([600n, 400n]);
    expect(distributeBigInt(0n, [3n, 7n])).toEqual([0n, 0n]);
    expect(distributeBigInt(50n, [0n, 0n])).toEqual([0n, 0n]);
  });
});

describe("xirr", () => {
  it("computes exact annual return for single deposit over one year", () => {
    const rate = xirr([
      { date: "2025-01-01", amount: -100_000_000 },
      { date: "2026-01-01", amount: 120_000_000 },
    ]);
    expect(rate).not.toBeNull();
    expect(rate!).toBeCloseTo(0.2, 4);
  });

  it("handles second deposit 2 months later accurately", () => {
    // 100M for 1 year + 100M for 10 months earning 20% annualized -> exact FV check
    const r = 0.2;
    const fv1 = 100 * Math.pow(1 + r, 365 / 365);
    const fv2 = 100 * Math.pow(1 + r, 306 / 365);
    const rate = xirr([
      { date: "2025-01-01", amount: -100 },
      { date: "2025-03-01", amount: -100 },
      { date: "2026-01-01", amount: fv1 + fv2 },
    ]);
    expect(rate).not.toBeNull();
    expect(rate!).toBeCloseTo(0.2, 3);
  });

  it("returns null for invalid or single-day cash flows", () => {
    expect(xirr([{ date: "2025-01-01", amount: -100 }])).toBeNull();
    expect(
      xirr([
        { date: "2025-01-01", amount: -100 },
        { date: "2025-01-01", amount: 120 },
      ]),
    ).toBeNull();
  });
});
