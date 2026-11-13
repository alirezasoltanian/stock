import { describe, expect, it } from "vitest";

import { formInteger, formJalaliDate } from "./input";

describe("form inputs", () => {
  it("reads integers typed with Persian digits and thousands separators", () => {
    expect(formInteger().parse("۱۲٬۵۰۰")).toBe(12_500n);
    expect(formInteger().parse("12,500")).toBe(12_500n);
    expect(formInteger().parse(" 7 ")).toBe(7n);
  });

  it("rejects decimals, negatives and values below the minimum", () => {
    expect(formInteger().safeParse("1.5").success).toBe(false);
    expect(formInteger().safeParse("-3").success).toBe(false);
    expect(formInteger(1n).safeParse("0").success).toBe(false);
  });

  it("reads Jalali dates and refuses future ones", () => {
    expect(formJalaliDate(() => "2026-11-13").parse("۱۴۰۵/۰۸/۲۲")).toBe("2026-11-13");
    expect(formJalaliDate(() => "2026-11-13").safeParse("1405/08/23").success).toBe(false);
    expect(formJalaliDate(() => "2026-11-13").safeParse("1405/13/01").success).toBe(false);
  });
});
