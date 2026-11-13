import { describe, expect, it } from "vitest";

import { screenshotToImport, type ScreenshotExtraction } from "./screenshot";

const base: ScreenshotExtraction = {
  broker: "مفید",
  pageKind: "portfolio",
  priceColumn: "average_buy",
  cashRial: 602_488_143,
  rowsCutOff: false,
  rows: [],
  notes: [],
};

describe("turning a screenshot reading into import rows", () => {
  it("uses the purchase average when the screenshot shows it", () => {
    const result = screenshotToImport({ ...base, rows: [{ symbol: "فولاد", quantity: 1000, price: 4200.5, pendingBonus: 0, valueRial: null }] });
    expect(result.rows[0]).toMatchObject({ symbol: "فولاد", quantity: 1000n, avgPriceRial: 4201n, costRial: 4_200_500n });
    expect(result.cashRial).toBe(602_488_143n);
    expect(result.warnings).toEqual([]);
  });

  it("removes the sale cost from a break-even price and says the result is dividend-adjusted", () => {
    const result = screenshotToImport({
      ...base,
      priceColumn: "break_even",
      rows: [{ symbol: "فسوژ", quantity: 1000, price: 8036, pendingBonus: 0, valueRial: null }],
    });
    // 8036 x (1 - 0.0088)
    expect(result.rows[0].costRial).toBe(7_965_283n);
    expect(result.warnings.join(" ")).toMatch(/سربه‌سر/);
  });

  it("keeps a bonus line as a pending entitlement, not as part of the holding", () => {
    const result = screenshotToImport({
      ...base,
      rows: [{ symbol: "تاصیکو", quantity: 68_543, price: 23_558, pendingBonus: 2_074, valueRial: null }],
    });
    expect(result.rows[0]).toMatchObject({ quantity: 68_543n, pendingBonus: 2_074n });
  });

  it("warns when the list was cut off or the page is not a portfolio", () => {
    expect(screenshotToImport({ ...base, rowsCutOff: true }).warnings.join(" ")).toMatch(/همه‌ی ردیف‌ها/);
    expect(screenshotToImport({ ...base, pageKind: "watchlist" }).warnings.join(" ")).toMatch(/پرتفوی نیست/);
  });

  it("drops rows without a usable quantity or price", () => {
    const result = screenshotToImport({
      ...base,
      rows: [
        { symbol: "الف", quantity: 0, price: 10, pendingBonus: 0, valueRial: null },
        { symbol: "ب", quantity: 10, price: null, pendingBonus: 0, valueRial: null },
      ],
    });
    expect(result.rows).toEqual([]);
    expect(result.warnings.join(" ")).toMatch(/ب/);
  });
});
