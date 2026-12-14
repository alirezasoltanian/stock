import { describe, expect, it } from "vitest";

import {
  plannedRiskReward,
  processOutcomeQuadrant,
  realizedRMultiple,
  suggestedPositionSize,
  summarizeJournal,
  tradeCapitalRisk,
} from "./metrics";
import { evaluatePersonalRules, type PersonalRuleRecord, type PortfolioSnapshot } from "./rules-engine";

describe("journal risk and R-multiple metrics", () => {
  it("computes planned reward-to-risk and rejects invalid stop/target ordering", () => {
    // Entry 10,000, stop 9,000 (1R = 1,000), target 12,500 (+2,500) => 2.5R
    expect(plannedRiskReward({ side: "buy", entryPriceRial: 10_000n, stopLossRial: 9_000n, targetPriceRial: 12_500n })).toBeCloseTo(2.5, 5);
    // Stop above entry for a buy is invalid
    expect(plannedRiskReward({ side: "buy", entryPriceRial: 10_000n, stopLossRial: 10_500n, targetPriceRial: 12_000n })).toBeNull();
    // Target below entry for a buy is invalid
    expect(plannedRiskReward({ side: "buy", entryPriceRial: 10_000n, stopLossRial: 9_000n, targetPriceRial: 9_500n })).toBeNull();
  });

  it("computes realized R-multiple for winning and losing trades", () => {
    // Bought at 10,000, stop 9,000 (1R = 1,000), exited at 13,000 => +3R
    expect(realizedRMultiple({ side: "buy", entryPriceRial: 10_000n, stopLossRial: 9_000n, exitPriceRial: 13_000n })).toBeCloseTo(3, 5);
    // Exited at 8,500 (slippage past stop) => -1.5R
    expect(realizedRMultiple({ side: "buy", entryPriceRial: 10_000n, stopLossRial: 9_000n, exitPriceRial: 8_500n })).toBeCloseTo(-1.5, 5);
  });

  it("computes capital risk and fixed-fractional position sizing", () => {
    const risk = tradeCapitalRisk({ entryPriceRial: 10_000n, stopLossRial: 9_000n, quantity: 2_000n, netWorthRial: 100_000_000n });
    expect(risk).toEqual({ riskRial: 2_000_000n, riskPercent: 2 });
    // 1% of 100M = 1M risk budget; 1,000 rial risk/share => 1,000 shares
    expect(suggestedPositionSize({ netWorthRial: 100_000_000n, riskPercent: 1, entryPriceRial: 10_000n, stopLossRial: 9_000n })).toBe(1_000n);
  });

  it("classifies the process-vs-outcome matrix and highlights dangerous wins in journal summary", () => {
    expect(processOutcomeQuadrant("bad", "good")).toBe("dangerous_win");
    expect(processOutcomeQuadrant("good", "bad")).toBe("bad_luck");

    const summary = summarizeJournal(
      [
        {
          action: "buy",
          entryPriceRial: 10_000n,
          stopLossRial: 9_000n,
          exitPriceRial: 12_000n,
          processQuality: "good",
          outcomeQuality: "good",
          ruleAdherence: "followed",
          biases: ["fomo"],
          reviewOn: "2026-11-10",
          reviewedAt: new Date("2026-11-12T00:00:00Z"),
        },
        {
          action: "buy",
          entryPriceRial: 10_000n,
          stopLossRial: 9_000n,
          exitPriceRial: 11_000n,
          processQuality: "bad",
          outcomeQuality: "good",
          ruleAdherence: "broken",
          biases: ["fomo", "anchoring"],
          reviewOn: "2026-11-11",
          reviewedAt: new Date("2026-11-12T00:00:00Z"),
        },
        {
          action: "buy",
          entryPriceRial: 10_000n,
          stopLossRial: 9_000n,
          exitPriceRial: null,
          processQuality: null,
          outcomeQuality: null,
          ruleAdherence: null,
          biases: [],
          reviewOn: "2026-11-13",
          reviewedAt: null,
        },
      ],
      "2026-11-13",
    );
    expect(summary).toMatchObject({
      total: 3,
      reviewed: 2,
      dueForReview: 1,
      averageR: 1.5,
      adherenceRate: 0.5,
      quadrants: { deservedWin: 1, badLuck: 0, dangerousWin: 1, disciplineError: 0 },
    });
    expect(summary.topBiases[0]).toEqual({ bias: "fomo", count: 2 });
  });
});

describe("personal rules engine", () => {
  const snapshot: PortfolioSnapshot = {
    netWorthRial: 100_000_000n,
    cashRial: 30_000_000n,
    holdings: [
      { insCode: "1", symbol: "فولاد", sectorName: "فلزات اساسی", valueRial: 15_000_000n },
      { insCode: "2", symbol: "فملی", sectorName: "فلزات اساسی", valueRial: 20_000_000n },
      { insCode: "3", symbol: "شبندر", sectorName: "فرآورده‌های نفتی", valueRial: 35_000_000n },
    ],
    tradesToday: 2,
  };

  const rules: PersonalRuleRecord[] = [
    { id: "r1", kind: "max_position_weight_pct", title: "سقف وزن نماد", description: "", severity: "hard", params: { maxPercent: 20 }, active: true },
    { id: "r2", kind: "max_sector_weight_pct", title: "سقف تمرکز صنعت", description: "", severity: "warn", params: { maxPercent: 40 }, active: true },
    { id: "r3", kind: "min_cash_reserve_pct", title: "حداقل نقدینگی", description: "", severity: "warn", params: { minPercent: 15 }, active: true },
    { id: "r4", kind: "min_risk_reward", title: "حداقل R/R", description: "", severity: "hard", params: { minRatio: 2 }, active: true },
    { id: "r5", kind: "max_trade_risk_pct", title: "سقف ریسک هر معامله", description: "", severity: "hard", params: { maxPercent: 1.5 }, active: true },
    { id: "r6", kind: "require_stop_loss", title: "الزام حد ضرر", description: "", severity: "hard", params: {}, active: true },
    { id: "r7", kind: "max_trades_per_day", title: "سقف معامله روزانه", description: "", severity: "warn", params: { maxCount: 2 }, active: true },
    { id: "r8", kind: "checklist", title: "پرهیز از صف خرید روز سوم", description: "روی هیجان وارد نشو", severity: "warn", params: {}, active: true },
    { id: "r9", kind: "max_position_weight_pct", title: "قاعده غیرفعال", description: "", severity: "hard", params: { maxPercent: 1 }, active: false },
  ];

  it("evaluates position weight, sector concentration, cash reserve, R/R, capital risk, daily count, and checklist deterministically", () => {
    // Buying 20M of فولاد (already 15M => 35% > 20%, sector فلزات اساسی becomes 55% > 40%, cash drops to 10M => 10% < 15%)
    // Price 10,000, stop 9,000 (risk = 2,000 * 1,000 = 2M => 2% > 1.5%), target 11,500 (R/R = 1.5 < 2)
    // Already 2 trades today => 3rd trade exceeds max 2.
    const results = evaluatePersonalRules(
      rules,
      {
        side: "buy",
        insCode: "1",
        symbol: "فولاد",
        sectorName: "فلزات اساسی",
        quantity: 2_000n,
        priceRial: 10_000n,
        stopLossRial: 9_000n,
        targetPriceRial: 11_500n,
      },
      snapshot,
    );

    const byId = new Map(results.map((r) => [r.ruleId, r]));
    expect(byId.has("r9")).toBe(false);
    expect(byId.get("r1")?.status).toBe("fail");
    expect(byId.get("r2")?.status).toBe("fail");
    expect(byId.get("r3")?.status).toBe("fail");
    expect(byId.get("r4")?.status).toBe("fail");
    expect(byId.get("r5")?.status).toBe("fail");
    expect(byId.get("r6")?.status).toBe("pass");
    expect(byId.get("r7")?.status).toBe("fail");
    expect(byId.get("r8")?.status).toBe("needs_check");
  });

  it("passes concentration, cash, risk and R/R checks for a disciplined buy", () => {
    // Buying 4M of a new symbol in a new sector (4% weight, 4% sector, 26% cash left)
    // Entry 10,000, stop 9,000 => risk = 400k (0.4% <= 1.5%), target 13,000 => R/R = 3 (>= 2)
    const results = evaluatePersonalRules(
      rules.filter((r) => r.id !== "r7"),
      {
        side: "buy",
        insCode: "99",
        symbol: "خساپا",
        sectorName: "خودرو",
        quantity: 400n,
        priceRial: 10_000n,
        stopLossRial: 9_000n,
        targetPriceRial: 13_000n,
      },
      snapshot,
    );

    const byId = new Map(results.map((r) => [r.ruleId, r]));
    expect(byId.get("r1")?.status).toBe("pass");
    expect(byId.get("r2")?.status).toBe("pass");
    expect(byId.get("r3")?.status).toBe("pass");
    expect(byId.get("r4")?.status).toBe("pass");
    expect(byId.get("r5")?.status).toBe("pass");
    expect(byId.get("r6")?.status).toBe("pass");
  });

  it("flags require_stop_loss as fail and R/R as needs_check when stop-loss is omitted", () => {
    const results = evaluatePersonalRules(
      rules.filter((r) => ["r4", "r5", "r6"].includes(r.id)),
      {
        side: "buy",
        insCode: "99",
        symbol: "خساپا",
        sectorName: "خودرو",
        quantity: 400n,
        priceRial: 10_000n,
      },
      snapshot,
    );
    const byId = new Map(results.map((r) => [r.ruleId, r]));
    expect(byId.get("r4")?.status).toBe("needs_check");
    expect(byId.get("r5")?.status).toBe("needs_check");
    expect(byId.get("r6")?.status).toBe("fail");
  });
});
