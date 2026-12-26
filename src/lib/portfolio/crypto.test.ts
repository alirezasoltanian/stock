import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { organization } from "@/db/schema";
import { buildTools } from "@/lib/agent/tools";
import { capitalSourcesOverview } from "@/lib/capital/overview";
import { createCapitalSource } from "@/lib/capital/service";
import { nobitexInstrumentInfo } from "@/lib/market/nobitex";
import { backfillHistory, ensureInstrument } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { portfolioOverview } from "@/lib/portfolio/overview";
import { createAccount, createBroker, createHolder, recordCashMove, recordTrade, type WorkspaceCtx } from "@/lib/portfolio/service";
import { approveProposal } from "@/lib/proposals/service";
import { parseQuantity } from "@/lib/quantity";
import { createTestDb } from "@/test/db";

const mockSources: MarketSources = {
  tsetmc: {
    search: async () => [],
    info: async () => {
      throw new Error("TSETMC should not be called for crypto");
    },
    quote: async () => {
      throw new Error("TSETMC quote should not be called for crypto");
    },
    history: async () => [],
    indexHistory: async () => [{ tradeDate: "2026-11-10", value: "2500000" }],
  },
  nobitex: {
    usdtRial: async () => 2_900_000n,
    search: async (query) => {
      const q = query.trim().toLowerCase();
      const all = [
        { insCode: "crypto:BTC", symbol: "BTC", name: "بیت‌کوین (Bitcoin)", market: "crypto" as const, active: true },
        { insCode: "crypto:ETH", symbol: "ETH", name: "اتریوم (Ethereum)", market: "crypto" as const, active: true },
      ];
      return all.filter((item) => item.symbol.toLowerCase().includes(q) || item.name.toLowerCase().includes(q));
    },
    info: async (insCode) => nobitexInstrumentInfo(insCode),
    quote: async (insCode) =>
      insCode === "crypto:BTC"
        ? { tradeDate: "2026-11-12", closeRial: 150_000_000_000n, lastRial: 150_000_000_000n, yesterdayRial: 145_000_000_000n }
        : { tradeDate: "2026-11-12", closeRial: 4_600_000_000n, lastRial: 4_600_000_000n, yesterdayRial: 4_500_000_000n },
    history: async (insCode) =>
      insCode === "crypto:BTC"
        ? [
            { tradeDate: "2026-11-12", closeRial: 150_000_000_000n, lastRial: 150_000_000_000n, yesterdayRial: 145_000_000_000n },
            { tradeDate: "2026-11-11", closeRial: 145_000_000_000n, lastRial: 145_000_000_000n, yesterdayRial: 140_000_000_000n },
            { tradeDate: "2026-11-10", closeRial: 140_000_000_000n, lastRial: 140_000_000_000n, yesterdayRial: 138_000_000_000n },
          ]
        : [],
  },
};

const runTool = (t: { execute?: (input: never, options: never) => unknown }, input: object) =>
  (t.execute as unknown as (input: object, options: object) => Promise<Record<string, unknown>>)(input, {
    toolCallId: "t",
    messages: [],
  });

describe("crypto portfolio, fees, capital sources, and agent flow", () => {
  let ctx: WorkspaceCtx;
  let close: () => Promise<void>;
  let accountId: string;

  beforeEach(async () => {
    const testDb = await createTestDb();
    close = testDb.close;
    const orgId = "org-crypto-test";
    await testDb.db.insert(organization).values({ id: orgId, name: "Crypto Workspace", slug: orgId, createdAt: new Date() });
    ctx = { db: testDb.db, organizationId: orgId, userId: null };
    const holder = await createHolder(ctx, "علی");
    const broker = await createBroker(ctx, "نوبیتکس");
    const account = await createAccount(ctx, { holderId: holder.id, brokerId: broker.id });
    accountId = account.id;
  }, 30_000);

  afterEach(async () => {
    await close();
  });

  it("tracks fractional BTC buys, partial sells, auto 0.25% Nobitex fees, and daily valuation", async () => {
    await ensureInstrument(ctx.db, mockSources, "crypto:BTC", new Date("2026-11-10T10:00:00Z"));
    await backfillHistory(ctx.db, mockSources, "crypto:BTC", "2026-11-10", new Date("2026-11-12T10:00:00Z"));

    await recordCashMove(ctx, { accountId, kind: "deposit", date: "2026-11-10", amountRial: 1_000_000_000n });

    // Buy 0.005 BTC @ 140,000,000,000 rial -> gross 700,000,000 rial, 0.25% fee = 1,750,000 rial, tax = 0
    const buyEntry = await recordTrade(ctx, {
      accountId,
      side: "buy",
      insCode: "crypto:BTC",
      date: "2026-11-10",
      quantity: parseQuantity("0.005", "crypto:BTC"),
      priceRial: 140_000_000_000n,
    });
    expect(buyEntry.feeRial).toBe(1_750_000n);
    expect(buyEntry.taxRial).toBe(0n);

    // Sell 0.002 BTC @ 150,000,000,000 rial -> gross 300,000,000 rial, 0.25% fee = 750,000 rial
    const sellEntry = await recordTrade(ctx, {
      accountId,
      side: "sell",
      insCode: "crypto:BTC",
      date: "2026-11-11",
      quantity: parseQuantity("0.002", "crypto:BTC"),
      priceRial: 150_000_000_000n,
    });
    expect(sellEntry.feeRial).toBe(750_000n);
    expect(sellEntry.taxRial).toBe(0n);

    const overview = await portfolioOverview(ctx, mockSources, [accountId], new Date("2026-11-12T10:00:00Z"));
    expect(overview.rows).toHaveLength(1);
    const btc = overview.rows[0];
    expect(btc.symbol).toBe("BTC");
    expect(btc.kind).toBe("crypto");
    expect(btc.quantity).toBe(parseQuantity("0.003", "crypto:BTC"));
    // Remaining cost = 3/5 of 701,750,000 = 421,050,000 rial -> avg = 140,350,000,000 rial per BTC
    expect(btc.costRial).toBe(421_050_000n);
    expect(btc.avgPriceRial).toBe(140_350_000_000n);
    // Market value of 0.003 BTC @ 150B = 450,000,000 rial; sell fee 0.25% = 1,125,000 -> liquidation = 448,875,000
    expect(btc.marketValueRial).toBe(450_000_000n);
    expect(btc.liquidationValueRial).toBe(448_875_000n);
    // Cash = 1,000,000,000 - 701,750,000 + (300,000,000 - 750,000) = 597,500,000
    expect(overview.totals.cashRial).toBe(597_500_000n);
    // Realized PnL = 299,250,000 - 280,700,000 = 18,550,000
    expect(overview.totals.realizedPnlRial).toBe(18_550_000n);
    // Break-even > avgPriceRial by ~0.25%
    expect(btc.breakEvenRial).toBeGreaterThan(btc.avgPriceRial);
    expect(btc.breakEvenRial!).toBeLessThan(141_000_000_000n);
  });

  it("supports AI propose_trades with fractional crypto quantities and capital source tracking", async () => {
    const source = await createCapitalSource(ctx, { name: "پس‌انداز کریپتو", kind: "personal" });
    await recordCashMove(ctx, {
      accountId,
      kind: "deposit",
      date: "2026-11-10",
      amountRial: 1_000_000_000n,
      allocations: [{ capitalSourceId: source.id, amountRial: 1_000_000_000n }],
    });

    const tools = buildTools(ctx, mockSources);
    const proposeRes = (await runTool(tools.propose_trades, {
      accountId,
      trades: [{ symbol: "بیت‌کوین", side: "buy", quantity: 0.005, priceRial: 140_000_000_000, date: "2026-11-10" }],
    })) as { proposalId: string; title: string; allocatedSources: string[] };

    expect(proposeRes.proposalId).toBeTruthy();
    expect(proposeRes.title).toContain("۰٫۰۰۵");
    expect(proposeRes.allocatedSources).toEqual(["پس‌انداز کریپتو"]);

    await approveProposal(ctx, mockSources, proposeRes.proposalId, new Date("2026-11-10T12:00:00Z"));

    const overviewTool = (await runTool(tools.portfolio_overview, {})) as {
      holdings: { symbol: string; quantity: string; kind: string }[];
    };
    expect(overviewTool.holdings[0]).toMatchObject({ symbol: "BTC", quantity: "0.005", kind: "crypto" });

    const capOverview = await capitalSourcesOverview(ctx, mockSources, { now: new Date("2026-11-12T10:00:00Z") });
    const srcReport = capOverview.reports.find((r) => r.sourceId === source.id)!;
    expect(srcReport.holdings[0].quantity).toBe(parseQuantity("0.005", "crypto:BTC"));
    expect(srcReport.holdings[0].marketValueRial).toBe(750_000_000n);
  });
});
