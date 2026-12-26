import { describe, expect, it } from "vitest";

import { screenshotToImport, screenshotToTrades, type ScreenshotExtraction } from "./screenshot";

const base: ScreenshotExtraction = {
  broker: "مفید",
  pageKind: "portfolio",
  priceColumn: "average_buy",
  cashRial: 602_488_143,
  rowsCutOff: false,
  rows: [],
  trades: [],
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

describe("turning a screenshot reading into trade rows", () => {
  const tradeBase: ScreenshotExtraction = {
    ...base,
    pageKind: "trades",
    priceColumn: "none",
    cashRial: null,
  };

  it("extracts executed buy and sell trades with normalized symbols, Jalali dates, and execution times", () => {
    const result = screenshotToTrades(
      {
        ...tradeBase,
        trades: [
          { symbol: "فولاد", side: "buy", quantity: 1000, priceRial: 5200, dateJalali: "1405/08/22", time: "۱۰:۱۰:۵۷", feeRial: 19_302, taxRial: null },
          { symbol: "شپنا", side: "sell", quantity: 500, priceRial: 6100, dateJalali: "۱۴۰۵/۰۸/۲۱", time: null, feeRial: null, taxRial: 15_250 },
        ],
      },
      "2026-11-15",
    );
    expect(result.trades).toEqual([
      { symbol: "فولاد", side: "buy", quantity: 1000n, priceRial: 5200n, date: "2026-11-13", executedTime: "10:10:57", feeRial: 19_302n, taxRial: null },
      { symbol: "شپنا", side: "sell", quantity: 500n, priceRial: 6100n, date: "2026-11-12", executedTime: null, feeRial: null, taxRial: 15_250n },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("uses the fallback date and warns when a trade has no readable date", () => {
    const result = screenshotToTrades(
      {
        ...tradeBase,
        trades: [{ symbol: "فولاد", side: "buy", quantity: 200, priceRial: 5000, dateJalali: null, feeRial: null, taxRial: null }],
      },
      "2026-11-15",
    );
    expect(result.trades[0]?.date).toBe("2026-11-15");
    expect(result.warnings.join(" ")).toMatch(/تاریخ/);
  });

  it("warns on an orders screenshot so the member verifies execution, and ignores non-trade pages", () => {
    const orders = screenshotToTrades(
      {
        ...tradeBase,
        pageKind: "orders",
        trades: [{ symbol: "فولاد", side: "buy", quantity: 100, priceRial: 5000, dateJalali: "1405/08/22", feeRial: null, taxRial: null }],
      },
      "2026-11-15",
    );
    expect(orders.trades).toHaveLength(1);
    expect(orders.warnings.join(" ")).toMatch(/سفارش/);

    const watchlist = screenshotToTrades({ ...tradeBase, pageKind: "watchlist" }, "2026-11-15");
    expect(watchlist.trades).toEqual([]);
    expect(watchlist.warnings.join(" ")).toMatch(/معامله/);
  });

  it("drops trades without usable quantity or price and warns when rows are cut off", () => {
    const result = screenshotToTrades(
      {
        ...tradeBase,
        rowsCutOff: true,
        trades: [
          { symbol: "الف", side: "buy", quantity: 0, priceRial: 1000, dateJalali: "1405/08/22", feeRial: null, taxRial: null },
          { symbol: "ب", side: "sell", quantity: 10, priceRial: null, dateJalali: "1405/08/22", feeRial: null, taxRial: null },
        ],
      },
      "2026-11-15",
    );
    expect(result.trades).toEqual([]);
    expect(result.warnings.join(" ")).toMatch(/ب/);
    expect(result.warnings.join(" ")).toMatch(/همه‌ی ردیف‌ها/);
  });
});
