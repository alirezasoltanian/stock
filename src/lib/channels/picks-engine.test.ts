import { describe, expect, it } from "vitest";

import type { SignalDailyQuote } from "./engine";
import {
  classifyPickVerdict,
  computeWatchlistScorecards,
  evaluatePick,
  evaluatePickBasket,
  type IndexDailyPoint,
  type PickScoreInput,
} from "./picks-engine";

function makeSessionDate(dayOffset: number): string {
  // Generates consecutive ISO dates starting from 2026-10-03 (Saturday) skipping Thu/Fri
  const base = new Date(Date.UTC(2026, 9, 3, 12, 0, 0));
  let tradingCount = 0;
  while (tradingCount < dayOffset) {
    base.setUTCDate(base.getUTCDate() + 1);
    const wd = base.getUTCDay();
    if (wd !== 4 && wd !== 5) tradingCount++;
  }
  return base.toISOString().slice(0, 10);
}

describe("watchlist pick evaluation, checkpoints, and TEDPIX alpha", () => {
  it("classifies all four verdicts based on net return and TEDPIX alpha", () => {
    expect(classifyPickVerdict(8.5, 4.2)).toBe("strong_win");
    expect(classifyPickVerdict(8.5, -3.0)).toBe("market_ride");
    expect(classifyPickVerdict(-2.0, 5.5)).toBe("defensive");
    expect(classifyPickVerdict(-6.0, -4.0)).toBe("loss");
    expect(classifyPickVerdict(3.0, null)).toBe("strong_win");
  });

  it("stays awaiting_market after close and evaluates next trading session with round-trip friction and TEDPIX alpha", () => {
    const pubSatAfterClose = new Date("2026-12-26T13:21:00Z"); // 16:51 Tehran Saturday
    const quotes: SignalDailyQuote[] = [
      { tradeDate: "2026-12-26", closeRial: 10_000n, lastRial: 10_000n, yesterdayRial: 9_800n },
    ];
    const indexSeries: IndexDailyPoint[] = [
      { tradeDate: "2026-12-26", value: 2_000_000 },
    ];

    const satEv = evaluatePick(
      { stance: "bullish", baselinePriceRial: 10_000n, publishedAt: pubSatAfterClose },
      { quotes, indexSeries, instrument: { market: "tse", kind: "stock" }, now: new Date("2026-12-26T15:00:00Z") },
    );
    expect(satEv.evaluated).toBe(false);
    expect(satEv.verdict).toBe("awaiting_market");

    // Sunday: stock +6% (10,600) => net +4.75%; TEDPIX +2% (2,040,000) => alpha +2.75% => strong_win!
    const sunEv = evaluatePick(
      { stance: "bullish", baselinePriceRial: 10_000n, publishedAt: pubSatAfterClose },
      {
        quotes: [
          ...quotes,
          { tradeDate: "2026-12-27", closeRial: 10_600n, lastRial: 10_600n, yesterdayRial: 10_000n },
        ],
        indexSeries: [...indexSeries, { tradeDate: "2026-12-27", value: 2_040_000 }],
        instrument: { market: "tse", kind: "stock" },
        now: new Date("2026-12-27T10:00:00Z"),
      },
    );
    expect(sunEv.evaluated).toBe(true);
    expect(sunEv.netReturnPercent).toBeCloseTo(4.75, 2);
    expect(sunEv.indexReturnPercent).toBeCloseTo(2.0, 2);
    expect(sunEv.alphaPercent).toBeCloseTo(2.75, 2);
    expect(sunEv.verdict).toBe("strong_win");

    // Bearish warning: stock drops -5% (9,500) while TEDPIX drops -1% (1,980,000) => net +5%, alpha +4% => strong_win
    const bearishEv = evaluatePick(
      { stance: "bearish", baselinePriceRial: 10_000n, publishedAt: pubSatAfterClose },
      {
        quotes: [
          ...quotes,
          { tradeDate: "2026-12-27", closeRial: 9_500n, lastRial: 9_500n, yesterdayRial: 10_000n },
        ],
        indexSeries: [...indexSeries, { tradeDate: "2026-12-27", value: 1_980_000 }],
        instrument: { market: "tse", kind: "stock" },
        now: new Date("2026-12-27T10:00:00Z"),
      },
    );
    expect(bearishEv.evaluated).toBe(true);
    expect(bearishEv.netReturnPercent).toBeCloseTo(5.0, 2);
    expect(bearishEv.alphaPercent).toBeCloseTo(4.0, 2);
    expect(bearishEv.verdict).toBe("strong_win");
  });

  it("locks 5d, 20d, and 60d checkpoints and uses locked 20d as primary scoring horizon", () => {
    const pubDate = makeSessionDate(0); // 2026-10-03
    const publishedAt = new Date(`${pubDate}T13:00:00Z`); // after close

    const quotes: SignalDailyQuote[] = [
      { tradeDate: pubDate, closeRial: 10_000n, lastRial: 10_000n, yesterdayRial: 10_000n },
    ];
    const indexSeries: IndexDailyPoint[] = [{ tradeDate: pubDate, value: 1_000_000 }];

    for (let s = 1; s <= 62; s++) {
      const d = makeSessionDate(s);
      // Day 5: +10% (11,000); Day 20: +25% (12,500); Day 60+: crashes back to -10% (9,000)
      const close = s === 5 ? 11_000n : s === 20 ? 12_500n : s >= 60 ? 9_000n : 10_500n;
      const idx = s === 5 ? 1_020_000 : s === 20 ? 1_050_000 : s >= 60 ? 980_000 : 1_010_000;
      quotes.push({ tradeDate: d, closeRial: close, lastRial: close, yesterdayRial: 10_000n });
      indexSeries.push({ tradeDate: d, value: idx });
    }

    const ev = evaluatePick(
      { stance: "bullish", baselinePriceRial: 10_000n, publishedAt },
      { quotes, indexSeries, instrument: { market: "tse", kind: "stock" }, now: new Date("2026-12-30T12:00:00Z") },
    );

    expect(ev.evaluated).toBe(true);
    expect(ev.sessionsElapsed).toBe(62);
    expect(ev.horizon5d?.locked).toBe(true);
    expect(ev.horizon5d?.netReturnPercent).toBeCloseTo(8.75, 2); // 10% - 1.25%
    expect(ev.horizon20d?.locked).toBe(true);
    expect(ev.horizon20d?.netReturnPercent).toBeCloseTo(23.75, 2); // 25% - 1.25%
    expect(ev.horizon20d?.alphaPercent).toBeCloseTo(18.75, 2); // 23.75% - 5%
    expect(ev.horizon60d?.locked).toBe(true);
    expect(ev.horizon60d?.netReturnPercent).toBeCloseTo(-11.25, 2);
    // Primary scoring horizon stays locked at 20d!
    expect(ev.primaryHorizon).toBe("20d");
    expect(ev.netReturnPercent).toBeCloseTo(23.75, 2);
    expect(ev.verdict).toBe("strong_win");
  });

  it("scores multi-stock watchlist posts as one equal-weight basket and shrinks small samples with Bayesian prior", () => {
    const pubAt = new Date("2026-12-26T13:30:00Z"); // after Saturday close
    const now = new Date("2026-12-27T10:00:00Z"); // Sunday after close

    const quotesBySymbol = new Map<string, SignalDailyQuote[]>([
      [
        "دالبر",
        [
          { tradeDate: "2026-12-26", closeRial: 10_000n, lastRial: 10_000n, yesterdayRial: 10_000n },
          { tradeDate: "2026-12-27", closeRial: 11_000n, lastRial: 11_000n, yesterdayRial: 10_000n }, // +10% -> +8.75% net
        ],
      ],
      [
        "اخابر",
        [
          { tradeDate: "2026-12-26", closeRial: 10_000n, lastRial: 10_000n, yesterdayRial: 10_000n },
          { tradeDate: "2026-12-27", closeRial: 10_000n, lastRial: 10_000n, yesterdayRial: 10_000n }, // 0% -> -1.25% net
        ],
      ],
      [
        "فملی",
        [
          { tradeDate: "2026-12-26", closeRial: 10_000n, lastRial: 10_000n, yesterdayRial: 10_000n },
          { tradeDate: "2026-12-27", closeRial: 12_000n, lastRial: 12_000n, yesterdayRial: 10_000n }, // +20% -> +18.75% net
        ],
      ],
    ]);
    const indexSeries: IndexDailyPoint[] = [
      { tradeDate: "2026-12-26", value: 2_000_000 },
      { tradeDate: "2026-12-27", value: 2_020_000 }, // +1%
    ];

    // Source A: 1 lucky post with 1 pick (+18.75% net, +17.75% alpha -> confidence = 17.75 / 4 = 4.44)
    // Source B: 5 consistent posts each +8.75% net, +7.75% alpha (1 of them is a 2-stock basket with دالبر+اخابر? Let's make 5 consistent دالبر baskets -> confidence = 5*7.75 / 8 = 4.84 > 4.44!)
    const picks: PickScoreInput[] = [
      {
        id: "a1",
        itemId: "item-a1",
        sourceId: "src-lucky",
        sourceName: "کانال شانسی",
        symbol: "فملی",
        stance: "bullish",
        baselinePriceRial: 10_000n,
        active: true,
        publishedAt: pubAt,
      },
      ...[1, 2, 3, 4, 5].map((i) => ({
        id: `b${i}`,
        itemId: `item-b${i}`,
        sourceId: "src-steady",
        sourceName: "کانال پایدار",
        symbol: "دالبر",
        stance: "bullish" as const,
        baselinePriceRial: 10_000n,
        active: true,
        publishedAt: pubAt,
      })),
      // Inactive pick on item-b1 must be ignored
      {
        id: "b1-inactive",
        itemId: "item-b1",
        sourceId: "src-steady",
        sourceName: "کانال پایدار",
        symbol: "اخابر",
        stance: "bullish",
        baselinePriceRial: 10_000n,
        active: false,
        publishedAt: pubAt,
      },
    ];

    const basket = evaluatePickBasket(
      "basket-2",
      [
        { ...picks[0], id: "x1", itemId: "basket-2", symbol: "دالبر" },
        { ...picks[0], id: "x2", itemId: "basket-2", symbol: "اخابر" },
      ],
      { quotesBySymbol, indexSeries, now },
    );
    expect(basket.totalPicks).toBe(2);
    expect(basket.netReturnPercent).toBeCloseTo(3.75, 2); // avg(8.75, -1.25)
    expect(basket.alphaPercent).toBeCloseTo(2.75, 2); // 3.75 - 1.00
    expect(basket.verdict).toBe("strong_win");

    const cards = computeWatchlistScorecards(picks, { quotesBySymbol, indexSeries, now });
    expect(cards).toHaveLength(2);
    // Steady channel (5 consistent baskets) outranks 1-shot lucky channel due to Bayesian sample-size prior!
    expect(cards[0].sourceId).toBe("src-steady");
    expect(cards[0]).toMatchObject({
      totalBaskets: 5,
      totalPicks: 5,
      evaluatedBaskets: 5,
      hitRate: 1,
      alphaHitRate: 1,
      avgReturnPercent: 8.75,
      avgAlphaPercent: 7.75,
    });
    expect(cards[1].sourceId).toBe("src-lucky");
    expect(cards[0].confidenceScore!).toBeGreaterThan(cards[1].confidenceScore!);
  });
});
