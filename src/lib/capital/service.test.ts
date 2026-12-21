import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, organization, priceDaily } from "@/db/schema";
import { replay } from "@/lib/ledger/engine";
import type { MarketSources } from "@/lib/market/sources";
import {
  createAccount,
  createBroker,
  createHolder,
  loadEvents,
  recordCashMove,
  recordOpeningBalance,
  recordTrade,
  reverseEntry,
} from "@/lib/portfolio/service";
import { createTestDb } from "@/test/db";

import { createFundPool, getFundPoolOverview, recordFundUnitEvent, reverseFundUnitEvent } from "./fund-service";
import { accountCapitalSnapshot, capitalSourcesOverview } from "./overview";
import {
  createCapitalSource,
  getOrCreateCapitalSource,
  recordBrokerTransfer,
  recordSourceReallocation,
  reverseSourceReallocation,
  setEntryAllocations,
} from "./service";

const PIAST = "111000";
const PKAVIR = "222000";

const mockSources: MarketSources = {
  tsetmc: {
    search: async () => [],
    info: async (insCode) => ({
      insCode,
      symbol: insCode === PIAST ? "پیاست" : "پکویر",
      name: insCode === PIAST ? "پیاست" : "پکویر",
      isin: null,
      market: "tse",
      kind: "stock",
      boardCode: "N1",
      sectorName: "لاستیک",
      underlyingInsCode: null,
      strikeRial: null,
      expiresOn: null,
      contractSize: null,
    }),
    quote: async (insCode) => ({
      insCode,
      tradeDate: "2026-06-01",
      closeRial: insCode === PIAST ? 12_000n : 15_000n,
      lastRial: insCode === PIAST ? 12_000n : 15_000n,
      yesterdayRial: insCode === PIAST ? 12_000n : 15_000n,
    }),
    history: async () => [],
    indexHistory: async () => [],
  },
  nobitex: {
    usdtRial: async () => 1_000_000n,
  },
};

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const me = () => ({ db: testDb.db, organizationId: "org-cap", userId: null });
let mofidId: string;
let agahId: string;
let fundAccId: string;

beforeAll(async () => {
  testDb = await createTestDb();
  await testDb.db.insert(organization).values({ id: "org-cap", name: "org-cap", slug: "org-cap", createdAt: new Date() });
  await testDb.db.insert(instrument).values([
    { insCode: PIAST, symbol: "پیاست", name: "پیاست", market: "tse", kind: "stock" },
    { insCode: PKAVIR, symbol: "پکویر", name: "پکویر", market: "tse", kind: "stock" },
  ]);
  await testDb.db.insert(priceDaily).values([
    { insCode: PIAST, tradeDate: "2026-06-01", closeRial: 12_000n, lastRial: 12_000n, yesterdayRial: 12_000n, verified: 1, fetchedAt: new Date("2026-06-01T12:00:00Z") },
    { insCode: PKAVIR, tradeDate: "2026-06-01", closeRial: 15_000n, lastRial: 15_000n, yesterdayRial: 15_000n, verified: 1, fetchedAt: new Date("2026-06-01T12:00:00Z") },
  ]);
  const holder = await createHolder(me(), "خودم");
  const familyHolder = await createHolder(me(), "سبد خانوادگی");
  const mofid = await createBroker(me(), "مفید");
  const agah = await createBroker(me(), "آگاه");
  mofidId = (await createAccount(me(), { holderId: holder.id, brokerId: mofid.id })).id;
  agahId = (await createAccount(me(), { holderId: holder.id, brokerId: agah.id })).id;
  fundAccId = (await createAccount(me(), { holderId: familyHolder.id, brokerId: mofid.id })).id;
}, 60_000);

afterAll(() => testDb.close());

describe("capital sources, allocations, and broker transfers", () => {
  it("deduplicates persistent capital sources by normalized Persian name", async () => {
    const s1 = await createCapitalSource(me(), { name: "حقوق کار اصلی", kind: "personal" });
    await expect(createCapitalSource(me(), { name: "حقوق   كار اصلي", kind: "personal" })).rejects.toThrow(/از قبل وجود دارد/);
    const reused = await getOrCreateCapitalSource(me(), { name: "حقوق کار اصلي" });
    expect(reused.id).toBe(s1.id);
  });

  it("tracks multi-source buy/sell/withdrawal/re-buy, auto-splits dividends, and rejects ambiguous unallocated sells", async () => {
    const rent = await createCapitalSource(me(), { name: "اجاره مغازه", kind: "goal" });
    const salary = await getOrCreateCapitalSource(me(), { name: "حقوق کار اصلی" });

    await recordOpeningBalance(me(), { accountId: mofidId, date: "2026-01-01", cashRial: 0n, positions: [] });
    await recordCashMove(me(), {
      accountId: mofidId,
      kind: "deposit",
      date: "2026-01-02",
      amountRial: 300_000_000n,
      allocations: [{ capitalSourceId: rent.id, amountRial: 300_000_000n }],
    });
    await recordCashMove(me(), {
      accountId: mofidId,
      kind: "deposit",
      date: "2026-01-02",
      amountRial: 200_000_000n,
      allocations: [{ capitalSourceId: salary.id, amountRial: 200_000_000n }],
    });

    // Split buy: 50,000 PIAST @ 10,000 rial -> 30,000 rent + 20,000 salary
    await recordTrade(me(), {
      accountId: mofidId,
      side: "buy",
      insCode: PIAST,
      date: "2026-01-03",
      quantity: 50_000n,
      priceRial: 10_000n,
      feeRial: 0n,
      allocations: [
        { capitalSourceId: rent.id, quantity: 30_000n },
        { capitalSourceId: salary.id, quantity: 20_000n },
      ],
    });

    // Auto-split dividend on PIAST (5,000,000 rial -> 3M rent + 2M salary)
    await recordCashMove(me(), {
      accountId: mofidId,
      kind: "dividend",
      insCode: PIAST,
      date: "2026-01-05",
      amountRial: 5_000_000n,
    });

    // Unallocated sell when split across two sources must prompt/reject
    await expect(
      recordTrade(me(), {
        accountId: mofidId,
        side: "sell",
        insCode: PIAST,
        date: "2026-01-10",
        quantity: 50_000n,
        priceRial: 10_000n,
        feeRial: 0n,
        taxRial: 0n,
      }),
    ).rejects.toThrow(/بین چند منبع سرمایه تقسیم شده/);

    // Explicit split sell: 30k rent + 20k salary
    await recordTrade(me(), {
      accountId: mofidId,
      side: "sell",
      insCode: PIAST,
      date: "2026-01-10",
      quantity: 50_000n,
      priceRial: 10_000n,
      feeRial: 0n,
      taxRial: 0n,
      allocations: [
        { capitalSourceId: rent.id, quantity: 30_000n },
        { capitalSourceId: salary.id, quantity: 20_000n },
      ],
    });

    // Withdraw 300M rent
    await recordCashMove(me(), {
      accountId: mofidId,
      kind: "withdrawal",
      date: "2026-01-11",
      amountRial: 300_000_000n,
      allocations: [{ capitalSourceId: rent.id, amountRial: 300_000_000n }],
    });

    // Buy 20k PKAVIR from salary
    await recordTrade(me(), {
      accountId: mofidId,
      side: "buy",
      insCode: PKAVIR,
      date: "2026-01-12",
      quantity: 20_000n,
      priceRial: 10_000n,
      feeRial: 0n,
      allocations: [{ capitalSourceId: salary.id, quantity: 20_000n }],
    });

    const snap = await accountCapitalSnapshot(me(), mofidId);
    const rentSnap = snap.sources.find((s) => s.sourceId === rent.id)!;
    const salarySnap = snap.sources.find((s) => s.sourceId === salary.id)!;
    expect(rentSnap.cashRial).toBe(3_000_000n); // dividend kept in rent
    expect(salarySnap.cashRial).toBe(2_000_000n); // dividend kept in salary
    expect(snap.holdersByInsCode[PKAVIR]).toEqual([{ sourceId: salary.id, name: "حقوق کار اصلی", isUnallocated: false, quantity: 20_000n }]);

    const overview = await capitalSourcesOverview(me(), mockSources, { now: new Date("2026-06-01T12:00:00Z") });
    const salaryReport = overview.reports.find((r) => r.sourceId === salary.id)!;
    expect(salaryReport.marketValueRial).toBe(300_000_000n); // 20k * 15,000
    expect(salaryReport.dividendsRial).toBe(2_000_000n);
    expect(salaryReport.xirr).not.toBeNull();
  });

  it("transfers shares (تغییر کارگزار ناظر) and cash between brokers preserving cost basis and source, and reverses both legs atomically", async () => {
    const salary = await getOrCreateCapitalSource(me(), { name: "حقوق کار اصلی" });
    await recordOpeningBalance(me(), { accountId: agahId, date: "2026-01-01", cashRial: 0n, positions: [] });

    // Transfer 5,000 PKAVIR from Mofid -> Agah
    const shareTransfer = await recordBrokerTransfer(me(), {
      fromAccountId: mofidId,
      toAccountId: agahId,
      date: "2026-02-01",
      insCode: PKAVIR,
      quantity: 5_000n,
      allocations: [{ capitalSourceId: salary.id, quantity: 5_000n }],
      note: "تغییر کارگزار ناظر",
    });

    // Transfer 1,000,000 rial cash from Mofid -> Agah with 2-day bank transit
    const cashTransfer = await recordBrokerTransfer(me(), {
      fromAccountId: mofidId,
      toAccountId: agahId,
      date: "2026-02-02",
      arrivalDate: "2026-02-04",
      amountRial: 1_000_000n,
      allocations: [{ capitalSourceId: salary.id, amountRial: 1_000_000n }],
    });

    const agahState = replay((await loadEvents(me(), [agahId])).map((e) => e.event));
    expect(agahState.positions.get(PKAVIR)).toEqual({ quantity: 5_000n, costRial: 50_000_000n });
    expect(agahState.cashRial).toBe(1_000_000n);

    // Reversing one leg of cashTransfer reverses both legs cleanly
    await reverseEntry(me(), cashTransfer.outEntry.id, "اشتباه در مبلغ");
    const agahAfter = replay((await loadEvents(me(), [agahId])).map((e) => e.event));
    expect(agahAfter.cashRial).toBe(0n);

    // Reallocate 2,000 PKAVIR in Agah from salary to rent, then reverse it
    const rent = await getOrCreateCapitalSource(me(), { name: "اجاره مغازه" });
    const realloc = await recordSourceReallocation(me(), {
      accountId: agahId,
      date: "2026-02-10",
      fromSourceId: salary.id,
      toSourceId: rent.id,
      insCode: PKAVIR,
      quantity: 2_000n,
      note: "انتقال داخلی به اجاره",
    });
    const agahSnap = await accountCapitalSnapshot(me(), agahId);
    expect(agahSnap.holdersByInsCode[PKAVIR]).toHaveLength(2);

    await reverseSourceReallocation(me(), realloc.id);
    const agahSnapAfter = await accountCapitalSnapshot(me(), agahId);
    expect(agahSnapAfter.holdersByInsCode[PKAVIR]).toEqual([{ sourceId: salary.id, name: "حقوق کار اصلی", isUnallocated: false, quantity: 5_000n }]);

    // Retroactive allocation test on a brand new deposit
    const unallocDep = await recordCashMove(me(), {
      accountId: agahId,
      kind: "deposit",
      date: "2026-02-15",
      amountRial: 10_000_000n,
    });
    await setEntryAllocations(me(), unallocDep.id, [{ capitalSourceId: rent.id, amountRial: 10_000_000n }]);
    const snapRetro = await accountCapitalSnapshot(me(), agahId);
    expect(snapRetro.sources.find((s) => s.sourceId === rent.id)!.cashRial).toBe(10_000_000n);
    expect(shareTransfer.transferGroupId).toBeTruthy();
  });

  it("manages NAV unitized fund pools with multi-date deposits and exact tranche tracking", async () => {
    const khala = await createCapitalSource(me(), { name: "خاله زهرا", kind: "family" });
    const daei = await createCapitalSource(me(), { name: "دایی محمد", kind: "family" });

    await recordOpeningBalance(me(), { accountId: fundAccId, date: "2026-01-01", cashRial: 0n, positions: [] });
    const pool = await createFundPool(me(), { name: "صندوق خانوادگی", accountId: fundAccId, initialUnitPriceRial: 10_000n });

    // Khala puts 100M rial @ NAV 10,000 with syncBrokerLedger -> 10,000 units + 100M cash in broker
    await recordFundUnitEvent(me(), mockSources, {
      fundPoolId: pool.id,
      capitalSourceId: khala.id,
      kind: "subscription",
      date: "2026-01-02",
      amountRial: 100_000_000n,
      syncBrokerLedger: true,
      now: new Date("2026-06-01T12:00:00Z"),
    });

    // Fund buys 10,000 PIAST @ 10,000 (price is now 12,000 on 2026-06-01 -> +20% growth, net worth ~119M after sell costs!)
    await recordTrade(me(), {
      accountId: fundAccId,
      side: "buy",
      insCode: PIAST,
      date: "2026-01-03",
      quantity: 10_000n,
      priceRial: 10_000n,
      feeRial: 0n,
    });

    // Two months later: Khala adds 60M & Daei adds 120M at the higher live NAV!
    const preOverview = await getFundPoolOverview(me(), mockSources, pool.id, new Date("2026-06-01T12:00:00Z"));
    expect(preOverview.currentNavPerUnitRial).toBeGreaterThan(11_500n);

    const daeiSub = await recordFundUnitEvent(me(), mockSources, {
      fundPoolId: pool.id,
      capitalSourceId: daei.id,
      kind: "subscription",
      date: "2026-03-02",
      amountRial: 120_000_000n,
      syncBrokerLedger: true,
      now: new Date("2026-06-01T12:00:00Z"),
    });

    const afterOverview = await getFundPoolOverview(me(), mockSources, pool.id, new Date("2026-06-01T12:00:00Z"));
    const khalaPart = afterOverview.participants.find((p) => p.capitalSourceId === khala.id)!;
    const daeiPart = afterOverview.participants.find((p) => p.capitalSourceId === daei.id)!;

    // Khala keeps her full ~19M profit; Daei enters at ~0% profit on day of entry!
    expect(khalaPart.netProfitRial).toBeGreaterThan(15_000_000n);
    expect(Math.abs(Number(daeiPart.netProfitRial))).toBeLessThan(100_000);

    // Reversing Daei's only subscription removes him from active participants cleanly
    await reverseFundUnitEvent(me(), daeiSub.id);
    const reversedOverview = await getFundPoolOverview(me(), mockSources, pool.id, new Date("2026-06-01T12:00:00Z"));
    expect(reversedOverview.participants.find((p) => p.capitalSourceId === daei.id)).toBeUndefined();
  });
});
