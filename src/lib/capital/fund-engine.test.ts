import { describe, expect, it } from "vitest";

import { computeMicroUnitsForAmount, formatMicroUnits, parseUnitsToMicro, replayFund, UNITS_SCALE } from "./fund-engine";

const KHALA = "src-khala-zahra";
const DAEI = "src-daei-mohammad";

describe("replayFund (NAV unitization)", () => {
  it("isolates first deposit gains from second deposit two months later and new investor entry", () => {
    // Day 1 (2026-01-01): Khala puts 100M rial @ NAV 10,000 -> 10,000 units
    const u1 = computeMicroUnitsForAmount(100_000_000n, 10_000n);
    expect(u1).toBe(10_000n * UNITS_SCALE);

    // Day 60 (2026-03-02): Pool grew 20% to 120M -> NAV = 12,000.
    // Khala adds 60M -> 5,000 units. Daei joins with 120M -> 10,000 units.
    // Total units = 25,000.
    const u2 = computeMicroUnitsForAmount(60_000_000n, 12_000n);
    const u3 = computeMicroUnitsForAmount(120_000_000n, 12_000n);
    expect(u2).toBe(5_000n * UNITS_SCALE);
    expect(u3).toBe(10_000n * UNITS_SCALE);

    // Day 120 (2026-05-01): Pool grows another 25% from 300M -> 375M (NAV = 15,000).
    const res = replayFund(
      [
        { id: "f1", capitalSourceId: KHALA, date: "2026-01-01", seq: 1, kind: "subscription", amountRial: 100_000_000n, navPerUnitRial: 10_000n, microUnits: u1 },
        { id: "f2", capitalSourceId: KHALA, date: "2026-03-02", seq: 2, kind: "subscription", amountRial: 60_000_000n, navPerUnitRial: 12_000n, microUnits: u2 },
        { id: "f3", capitalSourceId: DAEI, date: "2026-03-02", seq: 3, kind: "subscription", amountRial: 120_000_000n, navPerUnitRial: 12_000n, microUnits: u3 },
      ],
      375_000_000n,
      10_000n,
      "2026-05-01",
    );

    expect(res.problems).toEqual([]);
    expect(res.currentNavPerUnitRial).toBe(15_000n);
    expect(res.totalMicroUnits).toBe(25_000n * UNITS_SCALE);

    const khala = res.participants.find((p) => p.capitalSourceId === KHALA)!;
    const daei = res.participants.find((p) => p.capitalSourceId === DAEI)!;

    // Khala: 15,000 units = 60% = 225M (cost 160M, profit 65M)
    expect(khala.ownershipShare).toBeCloseTo(0.6, 6);
    expect(khala.currentValueRial).toBe(225_000_000n);
    expect(khala.netProfitRial).toBe(65_000_000n);
    // Tranche 1: 100M -> 150M (+50%), Tranche 2: 60M -> 75M (+25%)
    expect(khala.tranches[0].currentValueRial).toBe(150_000_000n);
    expect(khala.tranches[0].returnPct).toBeCloseTo(0.5, 4);
    expect(khala.tranches[1].currentValueRial).toBe(75_000_000n);
    expect(khala.tranches[1].returnPct).toBeCloseTo(0.25, 4);

    // Daei: 10,000 units = 40% = 150M (cost 120M, profit 30M = +25%)
    expect(daei.ownershipShare).toBeCloseTo(0.4, 6);
    expect(daei.currentValueRial).toBe(150_000_000n);
    expect(daei.netProfitRial).toBe(30_000_000n);
    expect(daei.simpleReturnPct).toBeCloseTo(0.25, 4);
  });

  it("handles redemptions, reversals, and unit string round-tripping", () => {
    const micro = parseUnitsToMicro("123.456789");
    expect(formatMicroUnits(micro)).toBe("123.456789");

    const res = replayFund(
      [
        { id: "f1", capitalSourceId: KHALA, date: "2026-01-01", seq: 1, kind: "subscription", amountRial: 10_000_000n, navPerUnitRial: 10_000n, microUnits: 1_000n * UNITS_SCALE },
        { id: "f2", capitalSourceId: KHALA, date: "2026-02-01", seq: 2, kind: "redemption", amountRial: 6_000_000n, navPerUnitRial: 12_000n, microUnits: 500n * UNITS_SCALE },
        { id: "f3", capitalSourceId: KHALA, date: "2026-02-01", seq: 3, kind: "redemption", amountRial: 9_000_000n, navPerUnitRial: 12_000n, microUnits: 750n * UNITS_SCALE },
      ],
      6_000_000n,
      10_000n,
      "2026-03-01",
    );
    expect(res.problems).toEqual([{ eventId: "f3", code: "insufficient_units" }]);
    expect(res.totalMicroUnits).toBe(500n * UNITS_SCALE);
  });
});
