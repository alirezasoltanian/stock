import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fxDaily, instrument, organization } from "@/db/schema";
import type { MarketSources } from "@/lib/market/sources";
import { createTestDb } from "@/test/db";

import { comparisonSeries } from "./comparison";
import { portfolioOverview, portfolioPerformanceSeries, portfolioValuation } from "./overview";
import { createAccount, createBroker, createHolder, recordOpeningBalance, recordTrade } from "./service";

const FOLAD = "46348559193224090";
let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: null });
const accounts: string[] = [];

const sources = {
  tsetmc: {
    info: async () => {
      throw new Error("not needed: instrument is seeded");
    },
    quote: async () => ({ tradeDate: "2026-11-11", closeRial: 5000n, lastRial: 5100n, yesterdayRial: 4800n }),
    history: async () => [{ tradeDate: "2026-11-10", closeRial: 4800n, lastRial: 4800n, yesterdayRial: 4700n }],
    indexHistory: async () => [
      { tradeDate: "2026-11-10", value: "8000000" },
      { tradeDate: "2026-11-11", value: "8400000" },
    ],
  },
  nobitex: { usdtRial: async () => 2_700_000n },
} as unknown as MarketSources;

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(instrument).values({ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse", kind: "stock" });
  const me = await createHolder(ws(), "خودم");
  for (const name of ["مفید", "آگاه"]) {
    const b = await createBroker(ws(), name);
    accounts.push((await createAccount(ws(), { holderId: me.id, brokerId: b.id })).id);
  }
  await recordOpeningBalance(ws(), { accountId: accounts[0], date: "2026-11-10", cashRial: 1_000_000n, positions: [{ insCode: FOLAD, quantity: 1000n, avgPriceRial: 4000n }] });
  await recordOpeningBalance(ws(), { accountId: accounts[1], date: "2026-11-10", cashRial: 0n, positions: [{ insCode: FOLAD, quantity: 1000n, avgPriceRial: 6000n }] });
}, 60_000);
afterAll(() => ctx.close());

describe("portfolio overview", () => {
  it("shows one row per instrument across brokers, valued at the closing price", async () => {
    const overview = await portfolioOverview(ws(), sources, accounts, new Date("2026-11-13T09:00:00Z"));
    expect(overview.rows).toHaveLength(1);
    expect(overview.rows[0]).toMatchObject({
      symbol: "فولاد",
      quantity: 2000n,
      avgPriceRial: 5000n,
      priceRial: 5000n,
      marketValueRial: 10_000_000n,
      weight: 1,
    });
    // Break-even covers the 0.88% a sale costs: 5000 / (1 - 0.0088), rounded up.
    expect(overview.rows[0].breakEvenRial).toBe(5045n);
    // Liquidation value is net of the 0.38% fee and 0.5% tax on a sale.
    expect(overview.rows[0].liquidationValueRial).toBe(10_000_000n - 38_000n - 50_000n);
    expect(overview.totals.cashRial).toBe(1_000_000n);
    expect(overview.since).toBe("2026-11-10");
  });

  it("compares returns with the index and USDT over the same days", async () => {
    const { series } = await portfolioOverview(ws(), sources, accounts, new Date("2026-11-13T09:00:00Z"));
    expect(series.map((day) => day.date)).toEqual(["2026-11-10", "2026-11-11", "2026-11-13"]);
    expect(series.at(-1)?.indexReturn).toBeCloseTo(0.05, 10);
    expect(series[0].netWorthRial).toBe(10_600_000n);
    expect(series.at(-1)?.portfolioReturn).toBeCloseTo(11 / 10.6 - 1, 10);
    expect(series.at(-1)?.usdtReturn).toBe(0);
  });

  it("backfills even a fully sold position and excludes appreciation before the opening date", async () => {
    const holder = await createHolder(ws(), "آزمون");
    const broker = await createBroker(ws(), "آزمون");
    const { id: accountId } = await createAccount(ws(), { holderId: holder.id, brokerId: broker.id });
    const insCode = "987654321";
    await ctx.db.insert(instrument).values({ insCode, symbol: "موج", name: "موج", market: "tse", kind: "stock" });
    await recordOpeningBalance(ws(), { accountId, date: "2026-11-10", cashRial: 0n,
      positions: [{ insCode, quantity: 100n, avgPriceRial: 1000n }] });
    await recordTrade(ws(), { accountId, insCode, date: "2026-11-11", side: "sell",
      quantity: 100n, priceRial: 5040n, feeRial: 0n, taxRial: 0n });
    const now = new Date("2026-11-13T09:00:00Z");
    const offline = { ...sources, tsetmc: { ...sources.tsetmc, history: async () => [] } };
    expect((await portfolioOverview(ws(), offline, [accountId], now)).series).toEqual([]);
    const overview = await portfolioOverview(ws(), sources, [accountId], now);
    expect(overview.rows).toEqual([]);
    expect(overview.series.at(-1)?.portfolioReturn).toBeCloseTo(0.05, 10);
  });

  it("measures the index from its last close on or before the start, even if the start is a non-trading day", async () => {
    const lateStart = { ...ws(), organizationId: "late" };
    await ctx.db.insert(organization).values({ id: "late", name: "late", slug: "late", createdAt: new Date() });
    const holder = await createHolder(lateStart, "دیگری");
    const broker = await createBroker(lateStart, "مفید");
    const account = await createAccount(lateStart, { holderId: holder.id, brokerId: broker.id });
    await recordOpeningBalance(lateStart, { accountId: account.id, date: "2026-11-13", cashRial: 1n, positions: [] });

    const { series } = await portfolioOverview(lateStart, sources, [account.id], new Date("2026-11-13T09:00:00Z"));
    expect(series).toHaveLength(1);
    expect(series[0].indexReturn).toBe(0);
  });

  it("backfills missing historical USDT rates so the comparison chart includes the USDT line", async () => {
    await ctx.db.delete(fxDaily);
    // Simulate fx_daily only having captured live rates after the portfolio's opening date (2026-11-10).
    await ctx.db.insert(fxDaily).values({
      pair: "USDT_IRR",
      rateDate: "2026-11-11",
      rateRial: 2_750_000n,
      source: "nobitex",
      fetchedAt: new Date("2026-11-11T17:30:00Z"),
    });
    const withUsdtHistory: MarketSources = {
      ...sources,
      nobitex: {
        ...sources.nobitex,
        history: async () => [
          { tradeDate: "2026-11-11", closeRial: 2_600_000n, lastRial: 2_600_000n, yesterdayRial: 2_500_000n },
          { tradeDate: "2026-11-10", closeRial: 2_500_000n, lastRial: 2_500_000n, yesterdayRial: 2_450_000n },
        ],
      },
    };

    const { series } = await portfolioOverview(ws(), withUsdtHistory, accounts, new Date("2026-11-13T09:00:00Z"));
    const chart = comparisonSeries(series);
    expect(chart.map((day) => day.date)).toEqual(["2026-11-10", "2026-11-11"]);
    expect(chart[0].usdt).toBe(0);
    // 2026-11-11 preserves the live 2,750,000 rial rate against backfilled 2,500,000 baseline (+10%).
    expect(chart[1].usdt).toBeCloseTo(0.1, 10);
  });

  it("only sees accounts in its own workspace", async () => {
    const overview = await portfolioOverview({ ...ws(), organizationId: "someone-else" }, sources, accounts);
    expect(overview.rows).toEqual([]);
  });

  it("computes valuation without triggering historical benchmark syncs, and series independently", async () => {
    const now = new Date("2026-11-13T09:00:00Z");
    const valuationOnlySources = {
      tsetmc: {
        info: sources.tsetmc.info,
        quote: sources.tsetmc.quote,
        history: async () => {
          throw new Error("valuation must not fetch historical prices");
        },
        indexHistory: async () => {
          throw new Error("valuation must not fetch index history");
        },
      },
      nobitex: {
        usdtRial: async () => {
          throw new Error("valuation must not sync USDT");
        },
      },
    } as unknown as MarketSources;

    const [valuation, perf, full] = await Promise.all([
      portfolioValuation(ws(), valuationOnlySources, accounts, now),
      portfolioPerformanceSeries(ws(), sources, accounts, now),
      portfolioOverview(ws(), sources, accounts, now),
    ]);

    expect(valuation).toEqual({
      since: full.since,
      rows: full.rows,
      totals: full.totals,
      problems: full.problems,
    });
    expect(perf).toEqual({
      since: full.since,
      series: full.series,
    });
  });
});
