import { describe, expect, it } from "vitest";

import {
  analyzeCapitalAllocationPlan,
  analyzeTradeBatchReadiness,
  computeMaxFitQuantity,
  findActiveLedgerDuplicates,
} from "./advisor";
import type { CapitalAllocationSlice, CapitalLedgerEntry } from "./engine";

const ACC = "acc-1";
const RENT = "src-rent";
const THAMASKAN = "3863538898378476";
const SYNERGY = "15001802434062073";
const MOJ = "999000111";

describe("capital advisor: duplicates, split-to-fit, deficit cover options, and missing holdings", () => {
  it("detects suspicious nearby-date duplicate buys in active ledger entries", () => {
    const entries: CapitalLedgerEntry[] = [
      {
        id: "b1",
        accountId: ACC,
        date: "2026-12-16",
        seq: 1,
        event: { id: "b1", kind: "buy", insCode: THAMASKAN, quantity: 40_000n, priceRial: 5690n, feeRial: 844_852n },
      },
      {
        id: "b2",
        accountId: ACC,
        date: "2026-12-18",
        seq: 2,
        event: { id: "b2", kind: "buy", insCode: THAMASKAN, quantity: 40_000n, priceRial: 5690n, feeRial: 844_852n },
      },
    ];
    const dups = findActiveLedgerDuplicates(entries, new Map([[THAMASKAN, "ثمسکن"]]));
    expect(dups).toHaveLength(1);
    expect(dups[0]).toMatchObject({
      entryId: "b2",
      matchedEntryId: "b1",
      symbol: "ثمسکن",
      dayDiff: 2,
      costRial: 228_444_852n,
    });
  });

  it("computes exact max fit quantity leaving minimal dust cash (zero-waste split)", () => {
    const fit = computeMaxFitQuantity({
      availableRial: 80_366_007n,
      quantity: 1000n,
      priceRial: 86_570n,
      feeRial: 103_884n,
      insCode: SYNERGY,
    });
    expect(fit).not.toBeNull();
    expect(fit!.fitQuantity).toBe(927n);
    expect(fit!.remainderQuantity).toBe(73n);
    expect(fit!.fitCostRial).toBeLessThanOrEqual(80_366_007n);
    expect(fit!.remainingDustRial).toBeGreaterThanOrEqual(0n);
    expect(fit!.remainingDustRial).toBeLessThan(86_700n);
  });

  it("blocks over-allocating buys to a capital source and returns concrete cover options + split suggestion", () => {
    const entries: CapitalLedgerEntry[] = [
      {
        id: "dep-1",
        accountId: ACC,
        date: "2026-12-16",
        seq: 1,
        event: { id: "dep-1", kind: "deposit", amountRial: 300_000_000n },
      },
      {
        id: "buy-1",
        accountId: ACC,
        date: "2026-12-16",
        seq: 2,
        event: { id: "buy-1", kind: "buy", insCode: THAMASKAN, quantity: 40_000n, priceRial: 5690n, feeRial: 844_852n },
      },
      {
        id: "buy-2",
        accountId: ACC,
        date: "2026-12-26",
        seq: 3,
        event: { id: "buy-2", kind: "buy", insCode: SYNERGY, quantity: 1000n, priceRial: 86_570n, feeRial: 103_884n },
      },
    ];
    const existingAllocs: CapitalAllocationSlice[] = [
      { ledgerEntryId: "dep-1", capitalSourceId: RENT, quantity: null, amountRial: 300_000_000n },
      { ledgerEntryId: "buy-1", capitalSourceId: RENT, quantity: 40_000n, amountRial: null },
    ];

    // Remaining cash in RENT is 300,000,000 - 228,444,852 = 71,555,148 rial.
    // Trying to allocate buy-2 (86,673,884 rial) should block and suggest exact split!
    const analysis = analyzeCapitalAllocationPlan({
      entries,
      allocations: existingAllocs,
      accountId: ACC,
      targetSourceId: RENT,
      targetSourceName: "رهن مغازه",
      targets: [{ ledgerEntryId: "buy-2" }],
      symbolByInsCode: new Map([
        [THAMASKAN, "ثمسکن"],
        [SYNERGY, "سینرژی"],
      ]),
    });

    expect(analysis.ok).toBe(false);
    expect(analysis.blockedByNegativeCash).toBe(true);
    expect(analysis.beforeCashRial).toBe(71_555_148n);
    expect(analysis.deficitRial).toBe(86_673_884n - 71_555_148n);
    expect(analysis.splitSuggestions).toHaveLength(1);
    expect(analysis.splitSuggestions[0].fitQuantity + analysis.splitSuggestions[0].remainderQuantity).toBe(1000n);
    expect(analysis.splitSuggestions[0].remainingDustRial).toBeLessThan(87_000n);
    expect(analysis.coverOptions.map((o) => o.kind)).toEqual(
      expect.arrayContaining(["split_to_fit", "record_missing_cash", "record_missing_holding_sale"]),
    );
  });

  it("flags unrecorded holdings on sells, projected negative account cash, and split options for funded sources", () => {
    const entries: CapitalLedgerEntry[] = [
      {
        id: "dep-1",
        accountId: ACC,
        date: "2026-12-16",
        seq: 1,
        event: { id: "dep-1", kind: "deposit", amountRial: 80_000_000n },
      },
    ];
    const allocations: CapitalAllocationSlice[] = [
      { ledgerEntryId: "dep-1", capitalSourceId: RENT, quantity: null, amountRial: 80_000_000n },
    ];

    const readiness = analyzeTradeBatchReadiness({
      entries,
      allocations,
      accountId: ACC,
      sourceNameById: new Map([[RENT, "رهن مغازه"]]),
      trades: [
        // Selling an unrecorded holding (موج)
        { symbol: "موج", insCode: MOJ, side: "sell", date: "2026-12-26", quantity: 1500n, priceRial: 181_505n },
        // Buying more than RENT's 80M cash without label
        { symbol: "سینرژی", insCode: SYNERGY, side: "buy", date: "2026-12-26", quantity: 1000n, priceRial: 86_570n, feeRial: 103_884n },
      ],
    });

    expect(readiness.missingHoldings).toHaveLength(1);
    expect(readiness.missingHoldings[0]).toMatchObject({
      symbol: "موج",
      heldQuantity: 0n,
      requiredQuantity: 1500n,
      shortfallQuantity: 1500n,
    });
    expect(readiness.unallocatedBuyFitSuggestions).toHaveLength(1);
    expect(readiness.unallocatedBuyFitSuggestions[0].bestSplits[0].symbol).toBe("سینرژی");
    expect(readiness.warnings.some((w) => w.includes("موج"))).toBe(true);
  });

  it("ignores <= 900K Toman dust in unallocatedBuyFitSuggestions and proposes 1-click sweep & top-up cashAdjustments", () => {
    // 1. Dust leftover (500K Tomans = 5,000,000 Rials <= 9,000,000 Rials) should NOT suggest slicing a new unallocated buy
    const dustEntries: CapitalLedgerEntry[] = [
      { id: "d1", accountId: ACC, date: "2026-12-10", seq: 1, event: { id: "d1", kind: "deposit", amountRial: 5_000_000n } },
      { id: "d2", accountId: ACC, date: "2026-12-10", seq: 2, event: { id: "d2", kind: "deposit", amountRial: 200_000_000n } },
    ];
    const dustAllocs: CapitalAllocationSlice[] = [
      { ledgerEntryId: "d1", capitalSourceId: RENT, quantity: null, amountRial: 5_000_000n },
    ];
    const dustReadiness = analyzeTradeBatchReadiness({
      entries: dustEntries,
      allocations: dustAllocs,
      accountId: ACC,
      sourceNameById: new Map([[RENT, "رهن مغازه"]]),
      trades: [
        { symbol: "سینرژی", insCode: SYNERGY, side: "buy", date: "2026-12-15", quantity: 1000n, priceRial: 86_570n, feeRial: 0n },
      ],
    });
    expect(dustReadiness.unallocatedBuyFitSuggestions).toEqual([]);

    // 2. Small shortfall (<= 900K Tomans) when unallocated has enough cash -> suggests top_up_from_unallocated first!
    const topUpEntries: CapitalLedgerEntry[] = [
      { id: "t1", accountId: ACC, date: "2026-12-10", seq: 1, event: { id: "t1", kind: "deposit", amountRial: 100_000_000n } },
      { id: "t2", accountId: ACC, date: "2026-12-10", seq: 2, event: { id: "t2", kind: "deposit", amountRial: 200_000_000n } },
    ];
    const topUpAllocs: CapitalAllocationSlice[] = [
      { ledgerEntryId: "t1", capitalSourceId: RENT, quantity: null, amountRial: 100_000_000n },
    ];
    const topUpReadiness = analyzeTradeBatchReadiness({
      entries: topUpEntries,
      allocations: topUpAllocs,
      accountId: ACC,
      sourceNameById: new Map([[RENT, "رهن مغازه"]]),
      trades: [
        {
          symbol: "سینرژی",
          insCode: SYNERGY,
          side: "buy",
          date: "2026-12-15",
          quantity: 1_200n,
          priceRial: 86_570n,
          feeRial: 0n,
          allocations: [{ capitalSourceId: RENT, sourceName: "رهن مغازه", quantity: 1_200n }],
        },
      ],
    });
    // Cost = 103,884,000 -> shortfall = 3,884,000 Rials (388.4K Tomans <= 900K Tomans)
    expect(topUpReadiness.cashAdjustments).toHaveLength(1);
    expect(topUpReadiness.cashAdjustments[0]).toMatchObject({
      kind: "top_up_from_unallocated",
      sourceId: RENT,
      amountRial: 3_884_000n,
    });

    // 3. Small leftover dust (<= 900K Tomans) -> suggests sweep_dust_to_unallocated
    const sweepReadiness = analyzeTradeBatchReadiness({
      entries: topUpEntries,
      allocations: topUpAllocs,
      accountId: ACC,
      sourceNameById: new Map([[RENT, "رهن مغازه"]]),
      trades: [
        {
          symbol: "سینرژی",
          insCode: SYNERGY,
          side: "buy",
          date: "2026-12-15",
          quantity: 1_100n,
          priceRial: 86_570n,
          feeRial: 0n,
          allocations: [{ capitalSourceId: RENT, sourceName: "رهن مغازه", quantity: 1_100n }],
        },
      ],
    });
    // Cost = 95,227,000 -> leftover = 4,773,000 Rials (477.3K Tomans <= 900K Tomans)
    expect(sweepReadiness.cashAdjustments).toHaveLength(1);
    expect(sweepReadiness.cashAdjustments[0]).toMatchObject({
      kind: "sweep_dust_to_unallocated",
      sourceId: RENT,
      amountRial: 4_773_000n,
    });

    // 4. Retroactive analyzeCapitalAllocationPlan offers top_up_from_unallocated first when shortfall <= 900K Tomans
    const plan = analyzeCapitalAllocationPlan({
      entries: [
        ...topUpEntries,
        { id: "b-over", accountId: ACC, date: "2026-12-15", seq: 3, event: { id: "b-over", kind: "buy", insCode: SYNERGY, quantity: 1_200n, priceRial: 86_570n, feeRial: 0n } },
      ],
      allocations: topUpAllocs,
      accountId: ACC,
      targetSourceId: RENT,
      targetSourceName: "رهن مغازه",
      targets: [{ ledgerEntryId: "b-over" }],
      symbolByInsCode: new Map([[SYNERGY, "سینرژی"]]),
    });
    expect(plan.blockedByNegativeCash).toBe(true);
    expect(plan.coverOptions[0].kind).toBe("top_up_from_unallocated");
  });
});
