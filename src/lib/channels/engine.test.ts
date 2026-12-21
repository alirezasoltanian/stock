import { describe, expect, it } from "vitest";

import {
  computeSourceScorecards,
  computeVirtualQuantity,
  detectConsensusAndConflicts,
  evaluateBranch,
  extractForwardSource,
} from "./engine";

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
});
