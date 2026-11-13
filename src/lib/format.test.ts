import { describe, expect, it } from "vitest";

import { formatDateFa, formatJalali, formatNumberFa, formatPercent, formatRial, formatToman } from "./format";

describe("Persian formatting", () => {
  it("writes numbers with Persian digits and separators", () => {
    expect(formatNumberFa(1234567)).toBe("۱٬۲۳۴٬۵۶۷");
  });

  it("shows rial amounts as toman", () => {
    expect(formatToman(12_345_670n)).toBe("۱٬۲۳۴٬۵۶۷ تومان");
  });

  it("rounds sub-toman rials to the nearest toman instead of dropping them", () => {
    expect(formatToman(15n)).toBe("۲ تومان");
    expect(formatToman(14n)).toBe("۱ تومان");
    expect(formatToman(-15n)).toBe("−۲ تومان");
  });

  it("keeps precision for amounts beyond what a float can hold", () => {
    expect(formatToman(90_071_992_547_409_930n)).toBe("۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳ تومان");
  });

  it("shows dates in the Jalali calendar in Tehran time", () => {
    // 2026-03-20T21:00Z is already 1405/01/01 in Tehran (UTC+3:30).
    expect(formatDateFa(new Date("2026-03-20T21:00:00Z"))).toBe("۱۴۰۵/۰۱/۰۱");
  });
});

describe("prices and percentages", () => {
  it("shows share prices in rial without a unit, as the market quotes them", () => {
    expect(formatRial(4950n)).toBe("۴٬۹۵۰");
  });

  it("shows returns as signed Persian percentages", () => {
    expect(formatPercent(0.0523)).toBe("+۵٫۲۳٪");
    expect(formatPercent(-0.1)).toBe("−۱۰٫۰۰٪");
    expect(formatPercent(0)).toBe("۰٫۰۰٪");
    expect(formatPercent(null)).toBe("—");
  });
});

describe("Jalali dates for display", () => {
  it("shows an ISO date as a Jalali date in Persian digits", () => {
    expect(formatJalali("2026-11-13")).toBe("۱۴۰۵/۰۸/۲۲");
  });
});
