import { describe, expect, it } from "vitest";

import { replay } from "@/lib/ledger/engine";
import { dailyPerformance } from "@/lib/portfolio/valuation";

import { computeProportionalAllocation, replayCapital, UNALLOCATED_SOURCE, type CapitalLedgerEntry } from "./engine";

const RENT = "src-rent";
const SALARY = "src-salary";
const ACC1 = "acc-mofid";
const ACC2 = "acc-agah";
const PIAST = "111";
const PKAVIR = "222";

describe("replayCapital", () => {
  it("tracks multi-source buy, split sell, withdrawal, and follow-up buy cleanly", () => {
    const entries: CapitalLedgerEntry[] = [
      { id: "e1", accountId: ACC1, date: "2026-01-01", seq: 1, event: { id: "e1", kind: "deposit", amountRial: 300_000_000n } },
      { id: "e2", accountId: ACC1, date: "2026-01-01", seq: 2, event: { id: "e2", kind: "deposit", amountRial: 200_000_000n } },
      // Buy 50,000 PIAST @ 10,000 rial (500M rial = 50M toman), 0 fee for clear math
      { id: "e3", accountId: ACC1, date: "2026-01-02", seq: 3, event: { id: "e3", kind: "buy", insCode: PIAST, quantity: 50_000n, priceRial: 10_000n, feeRial: 0n } },
      // Sell all 50,000 PIAST @ 10,000 rial (30k rent + 20k salary)
      { id: "e4", accountId: ACC1, date: "2026-01-10", seq: 4, event: { id: "e4", kind: "sell", insCode: PIAST, quantity: 50_000n, priceRial: 10_000n, feeRial: 0n, taxRial: 0n } },
      // Withdraw 300M rial (30M toman) from rent
      { id: "e5", accountId: ACC1, date: "2026-01-11", seq: 5, event: { id: "e5", kind: "withdrawal", amountRial: 300_000_000n } },
      // Buy 20,000 PKAVIR @ 10,000 rial (200M rial = 20M toman) from salary
      { id: "e6", accountId: ACC1, date: "2026-01-12", seq: 6, event: { id: "e6", kind: "buy", insCode: PKAVIR, quantity: 20_000n, priceRial: 10_000n, feeRial: 0n } },
    ];

    const allocations = [
      { ledgerEntryId: "e1", capitalSourceId: RENT, quantity: null, amountRial: 300_000_000n },
      { ledgerEntryId: "e2", capitalSourceId: SALARY, quantity: null, amountRial: 200_000_000n },
      { ledgerEntryId: "e3", capitalSourceId: RENT, quantity: 30_000n, amountRial: null },
      { ledgerEntryId: "e3", capitalSourceId: SALARY, quantity: 20_000n, amountRial: null },
      { ledgerEntryId: "e4", capitalSourceId: RENT, quantity: 30_000n, amountRial: null },
      { ledgerEntryId: "e4", capitalSourceId: SALARY, quantity: 20_000n, amountRial: null },
      { ledgerEntryId: "e5", capitalSourceId: RENT, quantity: null, amountRial: 300_000_000n },
      { ledgerEntryId: "e6", capitalSourceId: SALARY, quantity: 20_000n, amountRial: null },
    ];

    const result = replayCapital(entries, allocations);
    expect(result.problems).toEqual([]);

    const rent = result.sources.get(RENT)!;
    const salary = result.sources.get(SALARY)!;

    expect(rent.cashRial).toBe(0n);
    expect(rent.positions.size).toBe(0);
    expect(rent.depositsRial).toBe(300_000_000n);
    expect(rent.withdrawalsRial).toBe(300_000_000n);

    expect(salary.cashRial).toBe(0n);
    expect(salary.positions.get(PKAVIR)).toEqual({ quantity: 20_000n, costRial: 200_000_000n });
    expect(salary.depositsRial).toBe(200_000_000n);

    // Exact reconciliation with account ledger
    const accountState = replay(entries.map((entry) => entry.event));
    const sumCash = [...result.sources.values()].reduce((s, item) => s + item.cashRial, 0n);
    expect(sumCash).toBe(accountState.cashRial);
  });

  it("rejects selling more shares from a source than that source holds", () => {
    const entries: CapitalLedgerEntry[] = [
      { id: "e1", accountId: ACC1, date: "2026-01-01", seq: 1, event: { id: "e1", kind: "buy", insCode: PIAST, quantity: 1000n, priceRial: 1000n, feeRial: 0n } },
      { id: "e2", accountId: ACC1, date: "2026-01-02", seq: 2, event: { id: "e2", kind: "sell", insCode: PIAST, quantity: 800n, priceRial: 1200n, feeRial: 0n, taxRial: 0n } },
    ];
    const allocations = [
      { ledgerEntryId: "e1", capitalSourceId: RENT, quantity: 600n, amountRial: null },
      { ledgerEntryId: "e1", capitalSourceId: SALARY, quantity: 400n, amountRial: null },
      { ledgerEntryId: "e2", capitalSourceId: RENT, quantity: 800n, amountRial: null },
    ];
    const result = replayCapital(entries, allocations);
    expect(result.problems).toEqual([{ entryId: "e2", sourceId: RENT, code: "source_insufficient_quantity" }]);
  });

  it("preserves cost basis and source across inter-broker share and cash transfers without external cash flows", () => {
    const groupCash = "grp-cash";
    const groupShares = "grp-shares";
    const entries: CapitalLedgerEntry[] = [
      { id: "e1", accountId: ACC1, date: "2026-01-01", seq: 1, event: { id: "e1", kind: "deposit", amountRial: 1_000_000n } },
      { id: "e2", accountId: ACC1, date: "2026-01-02", seq: 2, event: { id: "e2", kind: "buy", insCode: PIAST, quantity: 100n, priceRial: 5_000n, feeRial: 1_000n } },
      // Transfer 60 shares from ACC1 -> ACC2 (تغییر کارگزار ناظر)
      { id: "e3", accountId: ACC1, date: "2026-01-05", seq: 3, event: { id: "e3", kind: "transfer_out", transferGroupId: groupShares, insCode: PIAST, quantity: 60n } },
      { id: "e4", accountId: ACC2, date: "2026-01-05", seq: 4, event: { id: "e4", kind: "transfer_in", transferGroupId: groupShares, insCode: PIAST, quantity: 60n, priceRial: 5_010n, amountRial: 300_600n } },
      // Transfer 200,000 rial cash ACC1 (Jan 6) -> ACC2 (Jan 8, T+2 transit)
      { id: "e5", accountId: ACC1, date: "2026-01-06", seq: 5, event: { id: "e5", kind: "transfer_out", transferGroupId: groupCash, amountRial: 200_000n } },
      { id: "e6", accountId: ACC2, date: "2026-01-08", seq: 6, event: { id: "e6", kind: "transfer_in", transferGroupId: groupCash, amountRial: 200_000n } },
    ];
    const allocations = [
      { ledgerEntryId: "e1", capitalSourceId: SALARY, quantity: null, amountRial: 1_000_000n },
      { ledgerEntryId: "e2", capitalSourceId: SALARY, quantity: 100n, amountRial: null },
      { ledgerEntryId: "e3", capitalSourceId: SALARY, quantity: 60n, amountRial: null },
      { ledgerEntryId: "e4", capitalSourceId: SALARY, quantity: 60n, amountRial: null },
      { ledgerEntryId: "e5", capitalSourceId: SALARY, quantity: null, amountRial: 200_000n },
      { ledgerEntryId: "e6", capitalSourceId: SALARY, quantity: null, amountRial: 200_000n },
    ];

    const result = replayCapital(entries, allocations);
    expect(result.problems).toEqual([]);

    const salary = result.sources.get(SALARY)!;
    expect(salary.depositsRial).toBe(1_000_000n);
    expect(salary.withdrawalsRial).toBe(0n);
    expect(salary.realizedPnlRial).toBe(0n);
    expect(salary.cashRial).toBe(499_000n);
    expect(salary.byAccount.get(ACC1)!.cashRial).toBe(299_000n);
    expect(salary.byAccount.get(ACC2)!.cashRial).toBe(200_000n);
    expect(salary.byAccount.get(ACC1)!.positions.get(PIAST)).toEqual({ quantity: 40n, costRial: 200_400n });
    expect(salary.byAccount.get(ACC2)!.positions.get(PIAST)).toEqual({ quantity: 60n, costRial: 300_600n });
    // Only the initial deposit is an external cash flow; matched transfers are excluded.
    expect(salary.cashFlows).toHaveLength(1);

    // Consolidated dailyPerformance keeps net worth flat during T+2 in-transit cash!
    const closes = new Map([[PIAST, new Map([["2026-01-05", 5_000n], ["2026-01-06", 5_000n], ["2026-01-07", 5_000n], ["2026-01-08", 5_000n]])]]);
    const perf = dailyPerformance(
      entries.map((entry) => ({ date: entry.date, event: entry.event })),
      closes,
      ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"],
    );
    expect(perf.map((day) => day.netWorthRial)).toEqual([999_000n, 999_000n, 999_000n, 999_000n]);
    expect(perf[3].cumulativeReturn).toBeCloseTo(0, 6);
  });

  it("supports reallocating unallocated holdings into named sources and auto-splitting dividends", () => {
    const entries: CapitalLedgerEntry[] = [
      { id: "e1", accountId: ACC1, date: "2026-01-01", seq: 1, event: { id: "e1", kind: "opening_position", insCode: PIAST, quantity: 1_000n, priceRial: 1_000n } },
    ];
    const reallocations = [
      {
        id: "r1",
        accountId: ACC1,
        date: "2026-01-02",
        seq: 1,
        fromSourceId: null,
        toSourceId: RENT,
        insCode: PIAST,
        quantity: 600n,
        amountRial: null,
        reversesId: null,
      },
      {
        id: "r2",
        accountId: ACC1,
        date: "2026-01-02",
        seq: 2,
        fromSourceId: null,
        toSourceId: SALARY,
        insCode: PIAST,
        quantity: 300n,
        amountRial: null,
        reversesId: null,
      },
    ];

    const state = replayCapital(entries, [], reallocations);
    expect(state.problems).toEqual([]);
    expect(state.sources.get(RENT)!.positions.get(PIAST)).toEqual({ quantity: 600n, costRial: 600_000n });
    expect(state.sources.get(SALARY)!.positions.get(PIAST)).toEqual({ quantity: 300n, costRial: 300_000n });
    expect(state.sources.get(UNALLOCATED_SOURCE)!.positions.get(PIAST)).toEqual({ quantity: 100n, costRial: 100_000n });

    // Proportional dividend split of 100,000 rial across named holders (unallocated keeps remainder implicitly)
    const split = computeProportionalAllocation(entries, [], reallocations, ACC1, PIAST, "2026-01-05", 100_000n);
    expect(split).toEqual([
      { capitalSourceId: RENT, share: 60_000n },
      { capitalSourceId: SALARY, share: 30_000n },
    ]);
  });
});
