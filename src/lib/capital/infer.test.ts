import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, organization } from "@/db/schema";
import type { MarketSources } from "@/lib/market/sources";
import {
  createAccount,
  createBroker,
  createHolder,
  recordCashMove,
  recordOpeningBalance,
  recordTrade,
} from "@/lib/portfolio/service";
import { approveProposal, createCashMoveProposal, createTradeImportProposal, getProposal } from "@/lib/proposals/service";
import { createTestDb } from "@/test/db";

import { accountCapitalSnapshot } from "./overview";
import { createCapitalSource } from "./service";

const PAYAZD = "444001";
const FSOJ = "444002";

const mockSources: MarketSources = {
  tsetmc: {
    search: async (q) => {
      if (q.includes("پیزد")) return [{ insCode: PAYAZD, symbol: "پیزد", name: "پیزد", market: "tse", active: true }];
      if (q.includes("فسوژ")) return [{ insCode: FSOJ, symbol: "فسوژ", name: "فسوژ", market: "tse", active: true }];
      return [];
    },
    info: async (insCode) => ({
      insCode,
      symbol: insCode === PAYAZD ? "پیزد" : "فسوژ",
      name: insCode === PAYAZD ? "پیزد" : "فسوژ",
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
      tradeDate: "2026-12-21",
      closeRial: insCode === PAYAZD ? 30_450n : 35_680n,
      lastRial: insCode === PAYAZD ? 30_450n : 35_680n,
      yesterdayRial: insCode === PAYAZD ? 30_450n : 35_680n,
    }),
    history: async () => [],
    indexHistory: async () => [],
  },
  nobitex: { usdtRial: async () => 1_000_000n },
};

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const me = () => ({ db: testDb.db, organizationId: "org-infer", userId: null });
let accSingle: string;
let accMulti: string;

beforeAll(async () => {
  testDb = await createTestDb();
  await testDb.db.insert(organization).values({ id: "org-infer", name: "org-infer", slug: "org-infer", createdAt: new Date() });
  await testDb.db.insert(instrument).values([
    { insCode: PAYAZD, symbol: "پیزد", name: "پیزد", market: "tse", kind: "stock" },
    { insCode: FSOJ, symbol: "فسوژ", name: "فسوژ", market: "tse", kind: "stock" },
  ]);
  const holder = await createHolder(me(), "خودم");
  const mofid = await createBroker(me(), "مفید");
  const agah = await createBroker(me(), "آگاه");
  accSingle = (await createAccount(me(), { holderId: holder.id, brokerId: mofid.id })).id;
  accMulti = (await createAccount(me(), { holderId: holder.id, brokerId: agah.id })).id;
  await recordOpeningBalance(me(), { accountId: accSingle, date: "2026-12-01", cashRial: 0n, positions: [] });
  await recordOpeningBalance(me(), { accountId: accMulti, date: "2026-12-01", cashRial: 0n, positions: [] });
}, 60_000);

afterAll(() => testDb.close());

describe("capital source automatic inference", () => {
  it("automatically allocates multi-trade screenshot buys and withdrawals when strictly one source has cash", async () => {
    const rahn = await createCapitalSource(me(), { name: "رهن مغازه", kind: "goal" });
    await recordCashMove(me(), {
      accountId: accSingle,
      kind: "deposit",
      date: "2026-12-18",
      amountRial: 1_050_000_000n,
      allocations: [{ capitalSourceId: rahn.id, amountRial: 1_050_000_000n }],
    });

    // Multi-trade screenshot import with NO explicit allocations -> all auto-assigned to رهن مغازه!
    const created = await createTradeImportProposal(me(), mockSources, {
      accountId: accSingle,
      source: "screenshot",
      trades: [
        { symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 6_000n, priceRial: 30_450n, feeRial: 0n },
        { symbol: "فسوژ", side: "buy", date: "2026-12-21", quantity: 3_000n, priceRial: 35_680n, feeRial: 0n },
        { symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 5_000n, priceRial: 30_450n, feeRial: 0n },
      ],
    });

    const pending = await getProposal(me(), created.id);
    if (pending.kind !== "trade_import") throw new Error("expected trade_import");
    expect(pending.payload.warnings).toEqual([]);
    for (const trade of pending.payload.trades) {
      expect(trade.allocations).toHaveLength(1);
      expect(trade.allocations[0].capitalSourceId).toBe(rahn.id);
      expect(trade.allocations[0].sourceName).toBe("رهن مغازه");
    }

    await approveProposal(me(), mockSources, created.id);

    // Direct manual buy without passing allocations also auto-assigns to رهن مغازه!
    await recordTrade(me(), {
      accountId: accSingle,
      side: "buy",
      insCode: PAYAZD,
      date: "2026-12-22",
      quantity: 1_000n,
      priceRial: 30_450n,
      feeRial: 0n,
    });

    // Withdrawal proposal without allocations auto-assigns to رهن مغازه too!
    const withdrawProp = await createCashMoveProposal(me(), {
      accountId: accSingle,
      source: "agent",
      moves: [{ kind: "withdrawal", date: "2026-12-22", amountRial: 100_000_000n }],
    });
    const pendingCash = await getProposal(me(), withdrawProp.id);
    if (pendingCash.kind !== "cash_move") throw new Error("expected cash_move");
    expect(pendingCash.payload.warnings).toEqual([]);
    expect(pendingCash.payload.moves[0].allocations[0].capitalSourceId).toBe(rahn.id);
    await approveProposal(me(), mockSources, withdrawProp.id);

    const snap = await accountCapitalSnapshot(me(), accSingle);
    expect(snap.holdersByInsCode[PAYAZD]).toEqual([{ sourceId: rahn.id, name: "رهن مغازه", isUnallocated: false, quantity: 12_000n }]);
    expect(snap.holdersByInsCode[FSOJ]).toEqual([{ sourceId: rahn.id, name: "رهن مغازه", isUnallocated: false, quantity: 3_000n }]);
  });

  it("flags ambiguity with a clear warning when two sources both hold cash", async () => {
    const rahn = await createCapitalSource(me(), { name: "اجاره مغازه", kind: "goal" });
    const salary = await createCapitalSource(me(), { name: "حقوق", kind: "personal" });

    await recordCashMove(me(), {
      accountId: accMulti,
      kind: "deposit",
      date: "2026-12-18",
      amountRial: 300_000_000n,
      allocations: [{ capitalSourceId: rahn.id, amountRial: 300_000_000n }],
    });
    await recordCashMove(me(), {
      accountId: accMulti,
      kind: "deposit",
      date: "2026-12-18",
      amountRial: 200_000_000n,
      allocations: [{ capitalSourceId: salary.id, amountRial: 200_000_000n }],
    });

    const created = await createTradeImportProposal(me(), mockSources, {
      accountId: accMulti,
      source: "screenshot",
      trades: [{ symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 1_000n, priceRial: 30_450n, feeRial: 0n }],
    });
    const pending = await getProposal(me(), created.id);
    if (pending.kind !== "trade_import") throw new Error("expected trade_import");
    expect(pending.payload.trades[0].allocations).toEqual([]);
    expect(pending.payload.warnings.some((w) => w.includes("چند منبع دارای نقد"))).toBe(true);
  });

  it("ignores parked dust cash (<= 900,000 Tomans) in a named source so future buys stay cleanly unallocated", async () => {
    const holder = await createHolder(me(), "تست خُرده‌نقد");
    const mofid = await createBroker(me(), "مفید-تست");
    const accDust = (await createAccount(me(), { holderId: holder.id, brokerId: mofid.id })).id;
    await recordOpeningBalance(me(), { accountId: accDust, date: "2026-12-01", cashRial: 0n, positions: [] });

    const shopDeposit = await createCapitalSource(me(), { name: "رهن مغازه ۲", kind: "goal" });
    // Deposit 10M Tomans (100M Rials) into رهن مغازه ۲
    await recordCashMove(me(), {
      accountId: accDust,
      kind: "deposit",
      date: "2026-12-10",
      amountRial: 100_000_000n,
      allocations: [{ capitalSourceId: shopDeposit.id, amountRial: 100_000_000n }],
    });
    // Buy 9.85M Tomans -> leaves 150K Tomans (1,500,000 Rials <= 9,000,000 Rials dust) in رهن مغازه ۲
    await recordTrade(me(), {
      accountId: accDust,
      side: "buy",
      insCode: PAYAZD,
      date: "2026-12-11",
      quantity: 3_234n,
      priceRial: 30_450n,
      feeRial: 24_700n,
      allocations: [{ capitalSourceId: shopDeposit.id, quantity: 3_234n }],
    });
    // Deposit 20M Tomans unallocated cash for unrelated trading
    await recordCashMove(me(), {
      accountId: accDust,
      kind: "deposit",
      date: "2026-12-12",
      amountRial: 200_000_000n,
    });

    // Future buy of another stock should NOT ask about رهن مغازه ۲ and should remain cleanly unallocated!
    const created = await createTradeImportProposal(me(), mockSources, {
      accountId: accDust,
      source: "screenshot",
      trades: [{ symbol: "فسوژ", side: "buy", date: "2026-12-15", quantity: 2_000n, priceRial: 35_680n, feeRial: 0n }],
    });
    const pending = await getProposal(me(), created.id);
    if (pending.kind !== "trade_import") throw new Error("expected trade_import");
    expect(pending.payload.trades[0].allocations).toEqual([]);
    expect(pending.payload.warnings).toEqual([]);
  });

  it("supports one-click sweep_dust_to_unallocated and top_up_from_unallocated on proposal approval", async () => {
    const holder = await createHolder(me(), "تست تراز");
    const agah = await createBroker(me(), "آگاه-تست");
    const accSettle = (await createAccount(me(), { holderId: holder.id, brokerId: agah.id })).id;
    await recordOpeningBalance(me(), { accountId: accSettle, date: "2026-12-01", cashRial: 200_000_000n, positions: [] });

    const rahnSweep = await createCapitalSource(me(), { name: "رهن تراز خُرده", kind: "goal" });
    await recordCashMove(me(), {
      accountId: accSettle,
      kind: "deposit",
      date: "2026-12-10",
      amountRial: 100_000_000n,
      allocations: [{ capitalSourceId: rahnSweep.id, amountRial: 100_000_000n }],
    });

    // 1) Slightly smaller buy (97.44M Rials -> leaves 2.56M Rials = 256K Tomans <= 900K Tomans) + sweep checkbox
    const sweepProp = await createTradeImportProposal(me(), mockSources, {
      accountId: accSettle,
      source: "agent",
      trades: [
        {
          symbol: "پیزد",
          side: "buy",
          date: "2026-12-11",
          quantity: 3_200n,
          priceRial: 30_450n,
          feeRial: 0n,
          allocations: [{ capitalSourceId: rahnSweep.id, sourceName: rahnSweep.name, quantity: 3_200n }],
        },
      ],
    });
    await approveProposal(me(), mockSources, sweepProp.id, new Date(), {
      cashAdjustments: [{ sourceId: rahnSweep.id, kind: "sweep_dust_to_unallocated" }],
    });
    const afterSweep = await accountCapitalSnapshot(me(), accSettle);
    const sweepSrc = afterSweep.sources.find((s) => s.sourceId === rahnSweep.id);
    const unallocAfterSweep = afterSweep.sources.find((s) => s.isUnallocated);
    expect(sweepSrc?.cashRial).toBe(0n);
    expect(unallocAfterSweep?.cashRial).toBe(202_560_000n);

    // 2) Slightly larger buy (103.53M Rials vs 100M Rials -> 353K Tomans shortfall <= 900K Tomans) + top-up checkbox
    const rahnTopUp = await createCapitalSource(me(), { name: "رهن تراز کسری", kind: "goal" });
    await recordCashMove(me(), {
      accountId: accSettle,
      kind: "deposit",
      date: "2026-12-12",
      amountRial: 100_000_000n,
      allocations: [{ capitalSourceId: rahnTopUp.id, amountRial: 100_000_000n }],
    });
    const topUpProp = await createTradeImportProposal(me(), mockSources, {
      accountId: accSettle,
      source: "agent",
      trades: [
        {
          symbol: "پیزد",
          side: "buy",
          date: "2026-12-13",
          quantity: 3_400n,
          priceRial: 30_450n,
          feeRial: 0n,
          allocations: [{ capitalSourceId: rahnTopUp.id, sourceName: rahnTopUp.name, quantity: 3_400n }],
        },
      ],
    });
    await approveProposal(me(), mockSources, topUpProp.id, new Date(), {
      cashAdjustments: [{ sourceId: rahnTopUp.id, kind: "top_up_from_unallocated" }],
    });
    const afterTopUp = await accountCapitalSnapshot(me(), accSettle);
    const topUpSrc = afterTopUp.sources.find((s) => s.sourceId === rahnTopUp.id);
    const unallocAfterTopUp = afterTopUp.sources.find((s) => s.isUnallocated);
    expect(topUpSrc?.cashRial).toBe(0n);
    expect(unallocAfterTopUp?.cashRial).toBe(202_560_000n - 3_530_000n);
    expect(afterTopUp.holdersByInsCode[PAYAZD]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceId: rahnSweep.id, quantity: 3_200n }),
        expect.objectContaining({ sourceId: rahnTopUp.id, quantity: 3_400n }),
      ]),
    );
  });
});
