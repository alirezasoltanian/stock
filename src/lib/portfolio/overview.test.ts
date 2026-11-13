import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, organization } from "@/db/schema";
import type { MarketSources } from "@/lib/market/sources";
import { createTestDb } from "@/test/db";

import { portfolioOverview } from "./overview";
import { createAccount, createBroker, createHolder, recordOpeningBalance } from "./service";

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
    history: async () => [],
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
    expect(series.at(-1)?.usdtReturn).toBe(0);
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

  it("only sees accounts in its own workspace", async () => {
    const overview = await portfolioOverview({ ...ws(), organizationId: "someone-else" }, sources, accounts);
    expect(overview.rows).toEqual([]);
  });
});
