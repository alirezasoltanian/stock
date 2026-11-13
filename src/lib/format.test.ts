import { describe, expect, it } from "vitest";

import { formatDateFa, formatNumberFa, formatToman } from "./format";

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
