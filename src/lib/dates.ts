import { isValidJalaaliDate, toGregorian, toJalaali } from "jalaali-js";

const pad = (value: number) => String(value).padStart(2, "0");

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** Replaces Persian and Arabic digits with ASCII digits. */
export function toLatinDigits(text: string) {
  return text.replace(/[۰-۹٠-٩]/g, (digit) => {
    const persian = PERSIAN_DIGITS.indexOf(digit);
    return String(persian >= 0 ? persian : ARABIC_DIGITS.indexOf(digit));
  });
}

/** TSETMC dates are integers like 20261111. */
export function dEvenToIso(dEven: number) {
  const text = String(dEven);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

/** "1405/08/22" (Persian digits allowed) to "2026-11-13", or null if it is not a real date. */
export function jalaliToIso(jalali: string) {
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(toLatinDigits(jalali.trim()));
  if (!match) return null;
  const [jy, jm, jd] = match.slice(1).map(Number);
  if (!isValidJalaaliDate(jy, jm, jd)) return null;
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return `${gy}-${pad(gm)}-${pad(gd)}`;
}

export function isoToJalali(iso: string) {
  const [gy, gm, gd] = iso.split("-").map(Number);
  const { jy, jm, jd } = toJalaali(gy, gm, gd);
  return `${jy}/${pad(jm)}/${pad(jd)}`;
}

const tehranFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The calendar day in Tehran, as ISO yyyy-mm-dd. */
export function tehranDate(at: Date = new Date()) {
  return tehranFormatter.format(at);
}
