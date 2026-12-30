import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { feeRate, fxDaily, indexDaily, instrument, priceDaily } from "@/db/schema";
import { createTestDb } from "@/test/db";

import type { MarketSources } from "./sources";
import { backfillHistory, backfillUsdtHistory, ensureInstrument, ensureUsdtHistory, performanceHistory, refreshQuotes, syncIndex, syncUsdt } from "./service";
import type { DailyPrice } from "./tsetmc-parse";

const FOLAD = "46348559193224090";
let ctx: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  ctx = await createTestDb();
}, 60_000);
afterAll(() => ctx.close());

beforeEach(async () => {
  await ctx.db.delete(priceDaily);
  await ctx.db.delete(indexDaily);
  await ctx.db.delete(fxDaily);
  await ctx.db
    .insert(instrument)
    .values({ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه اصفهان", market: "tse", kind: "stock" })
    .onConflictDoNothing();
});

const quote = (tradeDate: string, closeRial: bigint, yesterdayRial: bigint): DailyPrice => ({
  tradeDate,
  closeRial,
  lastRial: closeRial,
  yesterdayRial,
});

function fakeSources(
  overrides: {
    quote?: () => Promise<DailyPrice>;
    history?: () => Promise<DailyPrice[]>;
    usdtHistory?: (insCode: string, fromIso?: string) => Promise<DailyPrice[]>;
  } = {},
) {
  let quoteCalls = 0;
  const sources = {
    tsetmc: {
      quote: async () => {
        quoteCalls++;
        return overrides.quote ? overrides.quote() : quote("2026-11-11", 4950n, 4810n);
      },
      history: overrides.history ?? (async () => []),
      indexHistory: async () => [
        { tradeDate: "2026-11-10", value: "8357840.4" },
        { tradeDate: "2026-11-11", value: "8427303.9" },
      ],
    },
    nobitex: {
      usdtRial: async () => 2_701_540n,
      ...(overrides.usdtHistory ? { history: overrides.usdtHistory } : {}),
    },
  } as unknown as MarketSources;
  return { sources, calls: () => quoteCalls };
}

describe("refreshing quotes", () => {
  it("stores the quote and marks it verified when yesterday's price matches our stored close", async () => {
    await ctx.db.insert(priceDaily).values({ insCode: FOLAD, tradeDate: "2026-11-10", closeRial: 4810n, lastRial: 4810n, yesterdayRial: 4700n, fetchedAt: new Date("2026-11-12T09:00:00Z") });
    const { sources } = fakeSources();
    const [result] = await refreshQuotes(ctx.db, sources, [FOLAD], new Date("2026-11-13T09:00:00Z"));
    expect(result).toMatchObject({ insCode: FOLAD, tradeDate: "2026-11-11", closeRial: 4950n, verified: true, stale: false });
  });

  it("marks the quote unverified when yesterday's price disagrees with our stored close", async () => {
    await ctx.db.insert(priceDaily).values({ insCode: FOLAD, tradeDate: "2026-11-10", closeRial: 4700n, lastRial: 4700n, yesterdayRial: 4600n, fetchedAt: new Date("2026-11-12T09:00:00Z") });
    const { sources } = fakeSources();
    const [result] = await refreshQuotes(ctx.db, sources, [FOLAD], new Date("2026-11-13T09:00:00Z"));
    expect(result.verified).toBe(false);
  });

  it("does not call TSETMC again within a minute", async () => {
    const { sources, calls } = fakeSources();
    await refreshQuotes(ctx.db, sources, [FOLAD], new Date("2026-11-13T09:00:00Z"));
    await refreshQuotes(ctx.db, sources, [FOLAD], new Date("2026-11-13T09:00:30Z"));
    expect(calls()).toBe(1);
    await refreshQuotes(ctx.db, sources, [FOLAD], new Date("2026-11-13T09:01:30Z"));
    expect(calls()).toBe(2);
  });

  it("falls back to the last stored price, marked stale, when TSETMC fails", async () => {
    await ctx.db.insert(priceDaily).values({
      insCode: FOLAD,
      tradeDate: "2026-11-10",
      closeRial: 4810n,
      lastRial: 4810n,
      yesterdayRial: 4700n,
      fetchedAt: new Date("2026-11-12T09:00:00Z"),
    });
    const { sources } = fakeSources({ quote: () => Promise.reject(new Error("timeout")) });
    const [result] = await refreshQuotes(ctx.db, sources, [FOLAD], new Date("2026-11-13T09:00:00Z"));
    expect(result).toMatchObject({ tradeDate: "2026-11-10", closeRial: 4810n, stale: true });
  });

  it("returns nothing for an instrument with no price at all when TSETMC fails", async () => {
    const { sources } = fakeSources({ quote: () => Promise.reject(new Error("timeout")) });
    expect(await refreshQuotes(ctx.db, sources, [FOLAD], new Date())).toEqual([]);
  });
});

describe("history and benchmarks", () => {
  it("uses the last pre-halt close and shares the history request across portfolios", async () => {
    let requests = 0;
    const { sources } = fakeSources({
      history: async () => {
        requests++;
        return [quote("2026-11-11", 4950n, 4810n), quote("2026-08-01", 4810n, 4700n), quote("2026-07-31", 4700n, 4500n)];
      },
    });
    const read = () => performanceHistory(ctx.db, sources, [FOLAD], "2026-11-10", new Date("2026-11-13T09:00:00Z"));
    const [rows] = await Promise.all([read(), read()]);
    expect(requests).toBe(1);
    expect(rows.map(row => row.tradeDate).toSorted()).toEqual(["2026-08-01", "2026-11-11"]);
  });

  it("backfills official daily closes from a given date", async () => {
    const { sources } = fakeSources({
      history: async () => [quote("2026-11-11", 4950n, 4810n), quote("2026-11-10", 4810n, 4700n), quote("2026-11-09", 4700n, 4650n)],
    });
    expect(await backfillHistory(ctx.db, sources, FOLAD, "2026-11-10")).toBe(2);
    const rows = await ctx.db.select().from(priceDaily);
    expect(rows.map((r) => r.tradeDate).toSorted()).toEqual(["2026-11-10", "2026-11-11"]);
  });

  it("stores index closes and the daily USDT rate", async () => {
    const { sources } = fakeSources();
    await syncIndex(ctx.db, sources);
    await syncUsdt(ctx.db, sources, new Date("2026-11-13T09:00:00Z"));
    expect(await ctx.db.select({ d: indexDaily.tradeDate, v: indexDaily.value }).from(indexDaily)).toHaveLength(2);
    expect(await ctx.db.select({ d: fxDaily.rateDate, r: fxDaily.rateRial }).from(fxDaily)).toEqual([
      { d: "2026-11-13", r: 2_701_540n },
    ]);
  });

  it("backfills missing historical USDT closes without overwriting live rows or writing today", async () => {
    await ctx.db.insert(fxDaily).values({
      pair: "USDT_IRR",
      rateDate: "2026-11-11",
      rateRial: 2_750_000n,
      source: "nobitex",
      fetchedAt: new Date("2026-11-11T17:30:00Z"),
    });
    const { sources } = fakeSources({
      usdtHistory: async (insCode) => {
        expect(insCode).toBe("crypto:USDT");
        return [
          quote("2026-11-13", 2_800_000n, 2_790_000n),
          quote("2026-11-12", 2_720_000n, 2_700_000n),
          quote("2026-11-11", 2_600_000n, 2_550_000n),
          quote("2026-11-10", 2_500_000n, 2_480_000n),
          quote("2026-11-09", 2_480_000n, 2_450_000n),
        ];
      },
    });

    const inserted = await backfillUsdtHistory(ctx.db, sources, "2026-11-10", new Date("2026-11-13T09:00:00Z"));
    expect(inserted).toBe(2);
    const rows = (await ctx.db.select({ d: fxDaily.rateDate, r: fxDaily.rateRial }).from(fxDaily)).toSorted((a, b) =>
      a.d.localeCompare(b.d),
    );
    expect(rows).toEqual([
      { d: "2026-11-10", r: 2_500_000n },
      { d: "2026-11-11", r: 2_750_000n },
      { d: "2026-11-12", r: 2_720_000n },
    ]);
  });

  it("deduplicates concurrent ensureUsdtHistory calls and skips Nobitex once covered", async () => {
    let calls = 0;
    const { sources } = fakeSources({
      usdtHistory: async () => {
        calls++;
        return [
          quote("2026-11-11", 2_600_000n, 2_500_000n),
          quote("2026-11-10", 2_500_000n, 2_450_000n),
        ];
      },
    });
    await syncIndex(ctx.db, sources);
    const now = new Date("2026-11-13T09:00:00Z");

    await Promise.all([
      ensureUsdtHistory(ctx.db, sources, "2026-11-10", now),
      ensureUsdtHistory(ctx.db, sources, "2026-11-10", now),
    ]);
    expect(calls).toBe(1);

    // Once baseline and all TEDPIX sessions are covered, subsequent checks do not call Nobitex again.
    expect(await ensureUsdtHistory(ctx.db, sources, "2026-11-10", new Date("2026-11-13T12:00:00Z"))).toBe(0);
    expect(calls).toBe(1);
  });

  it("stores IRENEX instruments and seeds IRENEX commodity ETF fee rates", async () => {
    const sources = {
      tsetmc: {
        info: async (insCode: string) => ({
          insCode,
          symbol: "سینرژی",
          name: "صندوق سرمایه گذاری مبتنی بر کالای فارابی",
          isin: "IRTEETFD0009",
          market: "irenex" as const,
          kind: "etf_commodity" as const,
          boardCode: "EN",
          sectorName: "صندوق سرمایه گذاری قابل معامله",
          strikeRial: null,
          expiresOn: null,
          contractSize: null,
        }),
      },
    } as unknown as MarketSources;

    const stored = await ensureInstrument(ctx.db, sources, "45089143942380501", new Date("2026-12-21T10:00:00Z"));
    expect(stored).toMatchObject({ symbol: "سینرژی", market: "irenex", kind: "etf_commodity" });

    const fees = await ctx.db.select().from(feeRate).where(eq(feeRate.market, "irenex"));
    expect(fees.map((f) => ({ kind: f.kind, side: f.side, rate: Number(f.rate) })).toSorted((a, b) => a.side.localeCompare(b.side))).toEqual([
      { kind: "etf_commodity", side: "buy", rate: 0.0012 },
      { kind: "etf_commodity", side: "sell", rate: 0.0012 },
    ]);
  });
});
