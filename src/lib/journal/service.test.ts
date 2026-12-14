import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, organization, user } from "@/db/schema";
import type { MarketSources } from "@/lib/market/sources";
import { createAccount, createBroker, createHolder, recordOpeningBalance, recordTrade } from "@/lib/portfolio/service";
import { createTestDb } from "@/test/db";

import {
  checkRulesForTrade,
  createJournalEntry,
  createPersonalRule,
  installRulePresets,
  journalDashboard,
  listPersonalRules,
  reviewJournalEntry,
  togglePersonalRule,
} from "./service";

const FOLAD = "46348559193224090";
const FEMELI = "35425587644337450";

const sources = {
  tsetmc: {
    quote: async (insCode: string) => ({
      tradeDate: "2026-11-11",
      closeRial: insCode === FOLAD ? 5_000n : 10_000n,
      lastRial: 5_000n,
      yesterdayRial: 5_000n,
    }),
    indexHistory: async () => [{ tradeDate: "2026-11-11", value: "8400000" }],
    history: async () => [],
  },
  nobitex: { usdtRial: async () => 2_700_000n },
} as unknown as MarketSources;

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });
let accountId: string;

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values([
    { id: "org", name: "o", slug: "o", createdAt: new Date() },
    { id: "other", name: "x", slug: "x", createdAt: new Date() },
  ]);
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
  await ctx.db.insert(instrument).values([
    { insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse", kind: "stock", sectorName: "فلزات اساسی" },
    { insCode: FEMELI, symbol: "فملی", name: "ملی مس", market: "tse", kind: "stock", sectorName: "فلزات اساسی" },
  ]);
  const holder = await createHolder(ws(), "خودم");
  const broker = await createBroker(ws(), "مفید");
  accountId = (await createAccount(ws(), { holderId: holder.id, brokerId: broker.id })).id;
  // Opening: 4,000 FOLAD @ 5,000 = 20M + 80M cash = 100M total net worth
  await recordOpeningBalance(ws(), {
    accountId,
    date: "2026-11-10",
    cashRial: 80_000_000n,
    positions: [{ insCode: FOLAD, quantity: 4_000n, avgPriceRial: 5_000n }],
  });
  await recordTrade(ws(), {
    accountId,
    side: "buy",
    insCode: FEMELI,
    date: "2026-11-11",
    quantity: 2_000n,
    priceRial: 10_000n,
    feeRial: 0n,
  });
}, 60_000);
afterAll(() => ctx.close());

describe("personal rules service", () => {
  it("installs presets idempotently and lets the member toggle rules", async () => {
    const first = await installRulePresets(ws());
    expect(first).toBeGreaterThanOrEqual(7);
    const second = await installRulePresets(ws());
    expect(second).toBe(0);

    const rules = await listPersonalRules(ws());
    expect(rules.length).toBe(first);
    await togglePersonalRule(ws(), rules[0].id, false);
    expect((await listPersonalRules(ws())).find((r) => r.id === rules[0].id)?.active).toBe(false);
    await togglePersonalRule(ws(), rules[0].id, true);
  });

  it("evaluates real portfolio holdings and TSETMC sector concentration against active rules", async () => {
    // Current portfolio has 20M FOLAD + 20M FEMELI = 40M in فلزات اساسی (40% of 100M).
    // Buying another 10M FOLAD pushes FOLAD to 30% (> 20%) and فلزات اساسی to 50% (> 35%).
    const check = await checkRulesForTrade(
      ws(),
      sources,
      {
        side: "buy",
        insCode: FOLAD,
        symbol: "فولاد",
        quantity: 2_000n,
        priceRial: 5_000n,
        stopLossRial: 4_500n,
        targetPriceRial: 5_500n, // 1R < 2R
      },
      new Date("2026-11-11T10:00:00Z"),
    );

    const byKind = new Map(check.evaluations.map((e) => [e.kind, e]));
    expect(byKind.get("max_position_weight_pct")?.status).toBe("fail");
    expect(byKind.get("max_sector_weight_pct")?.status).toBe("fail");
    expect(byKind.get("min_risk_reward")?.status).toBe("fail");
    expect(byKind.get("require_stop_loss")?.status).toBe("pass");
    expect(check.snapshot.tradesToday).toBe(1);
  });

  it("isolates personal rules by workspace", async () => {
    await createPersonalRule({ ...ws(), organizationId: "other" }, { kind: "checklist", title: "قاعده دیگران", severity: "warn" });
    expect((await listPersonalRules(ws())).some((r) => r.title === "قاعده دیگران")).toBe(false);
  });
});

describe("decision journal service", () => {
  it("records a pre-trade decision, reviews it later, and computes dashboard analytics", async () => {
    const entry = await createJournalEntry(ws(), {
      accountId,
      insCode: FOLAD,
      symbol: "فولاد",
      action: "buy",
      decidedOn: "2026-11-11",
      horizon: "swing",
      thesis: "گزارش فروش ماهانه رشد ۳۵٪ داشته و روی حمایت ۴۸۰۰ واکنش مثبت داده است.",
      invalidation: "بسته شدن دو روز زیر ۴۵۰۰ با حجم بالا",
      preMortem: "افت نرخ دلار نیمایی یا ابلاغیهٔ قیمت‌گذاری دستوری",
      entryPriceRial: 5_000n,
      stopLossRial: 4_500n,
      targetPriceRial: 6_200n,
      quantity: 2_000n,
      confidence: 4,
      emotionalState: "calm",
      biases: ["confirmation_bias"],
      strategyTags: ["بنیادی"],
      reviewOn: "2026-11-13",
    });

    const beforeReview = await journalDashboard(ws(), "2026-11-13");
    expect(beforeReview.summary.dueForReview).toBe(1);

    await reviewJournalEntry(
      ws(),
      entry.id,
      {
        exitPriceRial: 6_000n, // +1000 / 500 = +2R
        processQuality: "good",
        outcomeQuality: "good",
        ruleAdherence: "followed",
        lesson: "صبر برای تایید حجم باعث ورود دقیق‌تر شد.",
      },
      new Date("2026-11-14T10:00:00Z"),
    );

    const afterReview = await journalDashboard(ws(), "2026-11-14");
    expect(afterReview.summary).toMatchObject({
      total: 1,
      reviewed: 1,
      dueForReview: 0,
      averageR: 2,
      adherenceRate: 1,
      quadrants: { deservedWin: 1, badLuck: 0, dangerousWin: 0, disciplineError: 0 },
    });
    // Workspace isolation
    expect((await journalDashboard({ ...ws(), organizationId: "other" }, "2026-11-14")).entries).toEqual([]);
  });
});
