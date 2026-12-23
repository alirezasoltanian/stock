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
});
