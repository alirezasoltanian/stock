import { describe, expect, it } from "vitest";

import { dEvenToIso, isoToJalali, jalaliToIso, tehranDate } from "./dates";

describe("dates", () => {
  it("turns TSETMC dEven numbers into ISO dates", () => {
    expect(dEvenToIso(20261111)).toBe("2026-11-11");
  });

  it("converts between Jalali and ISO dates", () => {
    expect(jalaliToIso("1405/01/01")).toBe("2026-03-21");
    expect(jalaliToIso("۱۴۰۵/۰۸/۲۲")).toBe("2026-11-13");
    expect(isoToJalali("2026-11-13")).toBe("1405/08/22");
  });

  it("rejects dates that do not exist in the Jalali calendar", () => {
    expect(jalaliToIso("1405/07/31")).toBeNull();
    expect(jalaliToIso("not a date")).toBeNull();
  });

  it("uses the Tehran calendar day, not UTC", () => {
    // 22:00 UTC is already the next day in Tehran (UTC+3:30).
    expect(tehranDate(new Date("2026-11-12T22:00:00Z"))).toBe("2026-11-13");
    expect(tehranDate(new Date("2026-11-12T20:00:00Z"))).toBe("2026-11-12");
  });
});
