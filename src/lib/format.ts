import { isoToJalali } from "@/lib/dates";

const numberFa = new Intl.NumberFormat("fa-IR");

const dateFa = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function formatNumberFa(value: number | bigint) {
  return numberFa.format(value);
}

/** Rial amounts are stored as integers; the UI shows toman, rounded half away from zero. */
export function formatToman(rial: bigint) {
  const negative = rial < 0n;
  const magnitude = negative ? -rial : rial;
  const toman = (magnitude + 5n) / 10n;
  return `${negative && toman > 0n ? "−" : ""}${formatNumberFa(toman)} تومان`;
}

export function formatDateFa(date: Date) {
  return dateFa
    .formatToParts(date)
    .filter((part) => part.type !== "literal")
    .map((part) => part.value)
    .join("/");
}

/** Share prices are quoted in rial on TSETMC and by brokers. */
export function formatRial(rial: bigint) {
  return formatNumberFa(rial);
}

const percentFa = new Intl.NumberFormat("fa-IR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatPercent(fraction: number | null) {
  if (fraction === null || !Number.isFinite(fraction)) return "—";
  const value = Math.abs(fraction * 100);
  const sign = fraction > 0 ? "+" : fraction < 0 ? "−" : "";
  return `${sign}${percentFa.format(value)}٪`;
}

/** An ISO date (yyyy-mm-dd) as a Jalali date in Persian digits, e.g. ۱۴۰۵/۰۸/۲۲. */
export function formatJalali(iso: string) {
  return isoToJalali(iso).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
}
