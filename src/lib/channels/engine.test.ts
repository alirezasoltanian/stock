import { describe, expect, it } from "vitest";

import {
  computeSourceScorecards,
  computeVirtualQuantity,
  detectConsensusAndConflicts,
  evaluateBranch,
  evaluateSignalLifecycle,
  extractForwardSource,
  type SignalDailyQuote,
} from "./engine";
import { dailyPriceBandPercent, isQuoteAfterSignal, isReturnPlausibleForBand, marketSessionHours } from "./market-rules";

describe("extracting forward source from Bale or Telegram-copied messages", () => {
  it("detects forward_from_chat, forward_from, and Telegram @handle signatures", () => {
    expect(
      extractForwardSource({
        forward_from_chat: { id: 12345, title: "تحلیل بنیادی بورس", username: "bonyadi_ir" },
        text: "فولاد خریدنی است",
      }),
    ).toEqual({
      externalKey: "bale_chat:12345",
      name: "تحلیل بنیادی بورس",
      origin: "bale_channel",
      username: "bonyadi_ir",
    });

    expect(
      extractForwardSource({
        forward_from: { id: 987, first_name: "رضا", last_name: "احمدی", username: "reza_a" },
        text: "شپنا را بفروش",
      }),
    ).toEqual({
      externalKey: "bale_user:987",
      name: "رضا احمدی",
      origin: "bale_user",
      username: "reza_a",
    });

    expect(
      extractForwardSource({
        text: "سیگنال خرید فولاد با هدف ۶۵۰۰\n@TseSignals",
      }),
    ).toEqual({
      externalKey: "handle:tsesignals",
      name: "@TseSignals",
      origin: "telegram_copy",
      username: "TseSignals",
    });

    // Structured #src header from Telegram Serverless (tgcloud) bridge takes top priority
    expect(
      extractForwardSource({
        forward_from_chat: { id: 6051864631, title: "replys", username: "replystest" },
        text: "#src: @bonyadi_kar | کانال بنیادی کار | tg:-1001234567890\n\nفولاد بررسی شد.",
      }),
    ).toEqual({
      externalKey: "tg:-1001234567890",
      name: "کانال بنیادی کار",
      origin: "telegram_copy",
      username: "bonyadi_kar",
    });

    // Relay channel forward (e.g. replys @replystest) with a different @handle signature at the end
    expect(
      extractForwardSource({
        forward_from_chat: { id: 6051864631, title: "replys", username: "replystest" },
        text: "رشد ۴۹ درصدی تقاضا\n✅کانال بنیادی کار\n@bonyadi_kar✅",
      }),
    ).toEqual({
      externalKey: "handle:bonyadi_kar",
      name: "@bonyadi_kar",
      origin: "telegram_copy",
      username: "bonyadi_kar",
    });
  });
});

describe("virtual sizing and shadow branch valuation", () => {
  it("computes virtual share quantities under percent_of_equity, fixed_amount, and risk_based modes", () => {
    // 10% of 100M = 10M budget @ 5,000 rial -> 2,000 shares
    expect(
      computeVirtualQuantity({
        allocationMode: "percent_of_equity",
        allocationValue: 10n,
        branchEquityRial: 100_000_000n,
        branchCashRial: 40_000_000n,
        priceRial: 5_000n,
      }),
    ).toBe(2_000n);

    // Fixed 15M capped by 10M available cash @ 5,000 -> 2,000 shares
    expect(
      computeVirtualQuantity({
        allocationMode: "fixed_amount",
        allocationValue: 15_000_000n,
        branchEquityRial: 100_000_000n,
        branchCashRial: 10_000_000n,
        priceRial: 5_000n,
      }),
    ).toBe(2_000n);

    // Risk 2% of 100M = 2M risk budget; entry 5,000 - stop 4,500 = 500/share -> 4,000 shares (20M cost <= 40M cash)
    expect(
      computeVirtualQuantity({
        allocationMode: "risk_based",
        allocationValue: 2n,
        branchEquityRial: 100_000_000n,
        branchCashRial: 40_000_000n,
        priceRial: 5_000n,
        stopLossRial: 4_500n,
      }),
    ).toBe(4_000n);
  });

  it("evaluates a forked shadow branch vs the do-nothing baseline with trading friction", () => {
    // Forked with 50M cash + 10,000 FOLAD @ 5,000 (initial = 100M).
    // Branch buys 5,000 SHABANDAR @ 4,000 (20M + ~74k fee). Later FOLAD stays 5,000, SHABANDAR rises to 6,000 (+50%!).
    const result = evaluateBranch({
      baseCashRial: 50_000_000n,
      basePositions: [{ insCode: "1", symbol: "فولاد", quantity: 10_000n, avgPriceRial: 5_000n }],
      actions: [{ side: "buy", symbol: "شبندر", insCode: "2", quantity: 5_000n, priceRial: 4_000n, occurredOn: "2026-11-15" }],
      pricesBySymbol: new Map([
        ["فولاد", 5_000n],
        ["شبندر", 6_000n],
      ]),
    });

    expect(result.doNothingNetWorthRial).toBe(100_000_000n);
    // Net worth should be ~109.926M (100M + 10M profit - ~74k buy fee)
    expect(result.netWorthRial).toBeGreaterThan(109_900_000n);
    expect(result.alphaVsDoNothingPercent).toBeGreaterThan(9.8);
  });
});

describe("channel signal scorecards and consensus/conflict radar", () => {
  it("computes hit rate, profit factor, flip-flops, and detects conflicts across channels", () => {
    const items = [
      {
        id: "1",
        sourceId: "s1",
        sourceName: "کانال الف",
        kind: "signal_buy" as const,
        primarySymbol: "فولاد",
        entryPriceRial: 5_000n,
        targetPriceRial: 6_000n,
        stopLossRial: 4_500n,
        outcomeStatus: "hit_target" as const,
        outcomePriceRial: 6_000n,
        publishedAt: new Date("2026-11-10T10:00:00Z"),
      },
      {
        id: "2",
        sourceId: "s1",
        sourceName: "کانال الف",
        kind: "signal_sell" as const,
        primarySymbol: "فولاد", // flipped on same symbol 3 days later!
        entryPriceRial: 6_000n,
        targetPriceRial: null,
        stopLossRial: null,
        outcomeStatus: "open" as const,
        outcomePriceRial: null,
        publishedAt: new Date("2026-11-13T10:00:00Z"),
      },
      {
        id: "3",
        sourceId: "s2",
        sourceName: "کانال ب",
        kind: "signal_buy" as const,
        primarySymbol: "فولاد",
        entryPriceRial: 6_000n,
        targetPriceRial: 7_000n,
        stopLossRial: 5_500n,
        outcomeStatus: "open" as const,
        outcomePriceRial: null,
        publishedAt: new Date("2026-11-13T11:00:00Z"),
      },
    ];

    const prices = new Map([["فولاد", 5_400n]]);
    const scorecards = computeSourceScorecards(items, prices);
    const s1 = scorecards.find((c) => c.sourceId === "s1");
    expect(s1).toMatchObject({ totalSignals: 2, targetsHit: 1, flipFlopCount: 1 });
    expect(s1!.hitRate).toBe(1);

    const radar = detectConsensusAndConflicts(items, 7, new Date("2026-11-14T10:00:00Z"));
    expect(radar).toEqual([
      expect.objectContaining({
        symbol: "فولاد",
        kind: "conflict",
      }),
    ]);
  });

  it("respects Iranian market hours, daily price bands, and conditional pullback/breakout entries", () => {
    // Market session close hours & daily bands
    expect(marketSessionHours({ market: "tse", kind: "stock" }).closeMinute).toBe(12 * 60 + 30);
    expect(marketSessionHours({ market: "ime", kind: "etf_commodity" }).closeMinute).toBe(18 * 60);
    expect(marketSessionHours({ market: "tse", kind: "etf_fixed_income" }).closeMinute).toBe(15 * 60);
    expect(dailyPriceBandPercent({ market: "tse", kind: "stock", boardCode: "N1" })).toBe(0.05);
    expect(dailyPriceBandPercent({ market: "ifb", kind: "stock", boardCode: "31" })).toBe(0.03);
    expect(dailyPriceBandPercent({ market: "tse", kind: "etf_equity", symbol: "اهرم", name: "صندوق اهرمی کاریزما" })).toBe(0.1);
    expect(dailyPriceBandPercent({ market: "ime", kind: "etf_commodity", symbol: "عیار" })).toBe(0.1);
    expect(dailyPriceBandPercent({ market: "crypto", kind: "crypto" })).toBeNull();

    // Post-close Saturday (2026-12-26 = Sat 1405/10/05) at 16:46 Tehran (13:16Z): same-day close is NOT after signal!
    const satAfterClose = new Date("2026-12-26T13:16:00Z"); // 16:46 Tehran
    expect(isQuoteAfterSignal("2026-12-26", satAfterClose, { market: "tse", kind: "stock" }, satAfterClose)).toBe(false);
    expect(isQuoteAfterSignal("2026-12-27", satAfterClose, { market: "tse", kind: "stock" }, new Date("2026-12-27T10:00:00Z"))).toBe(true);

    // Intraday stock signal posted at 10:00 Tehran (06:30Z): not evaluated at 11:00, evaluated after 12:30 close
    const satMidSession = new Date("2026-12-26T06:30:00Z"); // 10:00 Tehran
    expect(isQuoteAfterSignal("2026-12-26", satMidSession, { market: "tse", kind: "stock" }, new Date("2026-12-26T07:30:00Z"))).toBe(false);
    expect(isQuoteAfterSignal("2026-12-26", satMidSession, { market: "tse", kind: "stock" }, new Date("2026-12-26T09:10:00Z"))).toBe(true);

    // Gold ETF (عیار) posted at 16:28 Tehran (12:58Z): closes at 18:00, so not evaluated at 16:45, evaluated at 18:10
    const goldMid = new Date("2026-12-26T12:58:00Z"); // 16:28 Tehran
    expect(isQuoteAfterSignal("2026-12-26", goldMid, { market: "ime", kind: "etf_commodity" }, new Date("2026-12-26T13:15:00Z"))).toBe(false);
    expect(isQuoteAfterSignal("2026-12-26", goldMid, { market: "ime", kind: "etf_commodity" }, new Date("2026-12-26T14:40:00Z"))).toBe(true);

    // Exact reproduction of pullback buy bug: خودرو entry 950 when Saturday close is 1194 (posted after close)
    const khodroQuotes: SignalDailyQuote[] = [
      { tradeDate: "2026-12-26", closeRial: 1_194n, lastRial: 1_164n, yesterdayRial: 1_150n },
    ];
    const pullbackBuy = {
      id: "pb1",
      sourceId: "baba",
      sourceName: "بابا لنگ دراز",
      kind: "signal_buy" as const,
      primarySymbol: "خودرو",
      entryPriceRial: 950n,
      targetPriceRial: 1_663n,
      stopLossRial: null,
      outcomeStatus: "open" as const,
      outcomePriceRial: null,
      publishedAt: new Date("2026-12-26T13:42:00Z"), // 17:12 Tehran (after 12:30 close)
    };
    const sellAtClose = {
      id: "sell1",
      sourceId: "rasadchi",
      sourceName: "رصدچی بورس",
      kind: "signal_sell" as const,
      primarySymbol: "فسوژ",
      entryPriceRial: 37_390n,
      targetPriceRial: 30_000n,
      stopLossRial: null,
      outcomeStatus: "open" as const,
      outcomePriceRial: null,
      publishedAt: new Date("2026-12-26T13:16:00Z"), // 16:46 Tehran (after 12:30 close)
    };

    const satCards = computeSourceScorecards(
      [pullbackBuy, sellAtClose],
      new Map([
        ["خودرو", 1_194n],
        ["فسوژ", 37_390n],
      ]),
      {
        quotesBySymbol: new Map([
          ["خودرو", khodroQuotes],
          ["فسوژ", [{ tradeDate: "2026-12-26", closeRial: 37_390n, lastRial: 36_700n, yesterdayRial: 36_710n }]],
        ]),
        instrumentBySymbol: new Map([
          ["خودرو", { market: "tse", kind: "stock", boardCode: "N2" }],
          ["فسوژ", { market: "ifb", kind: "stock", boardCode: "1Z" }],
        ]),
        now: new Date("2026-12-26T14:00:00Z"),
      },
    );

    const babaSat = satCards.find((c) => c.sourceId === "baba")!;
    expect(babaSat).toMatchObject({ totalSignals: 1, evaluatedSignals: 0, waitingEntrySignals: 1, hitRate: null, avgReturnPercent: null });
    const rasadchiSat = satCards.find((c) => c.sourceId === "rasadchi")!;
    expect(rasadchiSat).toMatchObject({ totalSignals: 1, evaluatedSignals: 0, pendingSignals: 1, waitingEntrySignals: 0, hitRate: null, avgReturnPercent: null });

    // Next day (Sunday): خودرو rallies to 1250 without ever hitting 950 -> STILL waiting_entry (no fake profit!)
    // Meanwhile فسوژ drops to 35,500 -> sell signal IS evaluated with positive return (+5.05%)!
    const sunNow = new Date("2026-12-27T10:00:00Z"); // 13:30 Tehran Sunday
    const sunQuotesKhodro: SignalDailyQuote[] = [
      ...khodroQuotes,
      { tradeDate: "2026-12-27", closeRial: 1_250n, lastRial: 1_240n, yesterdayRial: 1_194n },
    ];
    const sunEvKhodro = evaluateSignalLifecycle(pullbackBuy, {
      quotes: sunQuotesKhodro,
      instrument: { market: "tse", kind: "stock", boardCode: "N2" },
      now: sunNow,
    });
    expect(sunEvKhodro.status).toBe("waiting_entry");
    expect(sunEvKhodro.evaluated).toBe(false);

    const sunEvFesouj = evaluateSignalLifecycle(sellAtClose, {
      quotes: [
        { tradeDate: "2026-12-26", closeRial: 37_390n, lastRial: 36_700n, yesterdayRial: 36_710n },
        { tradeDate: "2026-12-27", closeRial: 35_500n, lastRial: 35_400n, yesterdayRial: 37_390n },
      ],
      instrument: { market: "ifb", kind: "stock", boardCode: "1Z" },
      now: sunNow,
    });
    expect(sunEvFesouj.status).toBe("open");
    expect(sunEvFesouj.evaluated).toBe(true);
    expect(sunEvFesouj.netReturnPercent).toBeCloseTo(5.05, 1);

    // Later (Monday): خودرو drops to 940 and closes 980 -> pullback entry activates and evaluates!
    const monEvKhodro = evaluateSignalLifecycle(pullbackBuy, {
      quotes: [
        ...sunQuotesKhodro,
        { tradeDate: "2026-12-28", closeRial: 980n, lastRial: 940n, yesterdayRial: 1_000n },
      ],
      instrument: { market: "tse", kind: "stock", boardCode: "N2" },
      now: new Date("2026-12-28T10:00:00Z"),
    });
    expect(monEvKhodro.status).toBe("open");
    expect(monEvKhodro.activatedOn).toBe("2026-12-28");
    expect(monEvKhodro.evaluated).toBe(true);
    // (980 - 950)/950 - 0.0125 = +1.91%
    expect(monEvKhodro.netReturnPercent).toBeCloseTo(1.91, 1);

    // Daily price-limit plausibility check (fallback when pubQuote missing)
    expect(isReturnPlausibleForBand(0.25, 0.05, 1, 0.03)).toBe(false); // +25% in 1 day on ±5% stock is impossible
    expect(isReturnPlausibleForBand(0.18, 0.1, 1, 0.09)).toBe(true);   // leveraged ±10% ETF intraday swing is plausible
    expect(isReturnPlausibleForBand(0.25, 0.05, 1, 0.24)).toBe(true);  // uncapped post-assembly re-opening IS allowed
  });
});
