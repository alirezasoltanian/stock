/**
 * Reads the portfolio export of Mofid's Easy Trader ("خروجی اکسل" of the portfolio page).
 * Columns are found by header name, so a reordered export still works.
 */
import ExcelJS from "exceljs";

import { normalizeFa } from "@/lib/market/tsetmc-parse";

/** The 41 headers of the export as of 1405/08. */
export const MOFID_HEADERS = [
  "نام نماد",
  "تاریخ آخرین تراکنش و رویداد",
  "تعداد دارایی",
  "تعداد سهام جایزه",
  "تعداد حق تقدم",
  "ارزش فعلی",
  "آخرین قیمت",
  "درصد آخرین قیمت",
  " قیمت پایانی",
  "درصد قیمت پایانی",
  "سود و زیان امروز",
  "سود نقدی مجامع در آخرین دوره",
  "آخرین سود نقدی مجمع",
  "سود نقدی کل مجامع",
  "سود و زیان فعلی",
  "درصد سود و زیان فعلی",
  "قیمت سر به سر بر حسب میانگین خرید در آخرین دوره",
  "قیمت سر به سر  بر حسب میانگین خرید در آخرین دوره تعدیل نشده توسط سود نقدی مجمع",
  "قیمت میانگین خرید در آخرین دوره با لحاظ کارمزد",
  "قیمت میانگین خرید در آخرین دوره تعدیل نشده توسط سود نقدی مجمع با لحاظ کارمزد",
  "قیمت میانگین کل خرید با لحاظ کارمزد",
  "قیمت میانگین کل خرید تعدیل نشده توسط سود نقدی مجمع با لحاظ کارمزد",
  "ارزش خرید ها در آخرین دوره با لحاظ کارمزد",
  "ارزش کل خرید ها با لحاظ کارمزد",
  "قیمت میانگین فروش در آخرین دوره با لحاظ کارمزد",
  "قیمت میانگین کل فروش با لحاظ کارمزد",
  "ارزش فروش ها در آخرین دوره با لحاظ کارمزد",
  "ارزش کل فروش ها با لحاظ کارمزد",
  "تعداد سهام خریداری شده در آخرین دوره",
  "تعداد کل سهام خریداری شده",
  "تعداد سهام فروخته شده در آخرین دوره",
  "تعداد کل سهام فروخته شده",
  "سود و زیان حاصل از فروش سهام در آخرین دوره با لحاظ کارمزد",
  "سود و زیان حاصل از فروش سهام در آخرین دوره با لحاظ کارمزد بر حسب میانگین خرید تعدیل نشده توسط سود نقدی مجمع",
  "سود و زیان کل حاصل از فروش سهام با لحاظ کارمزد",
  "سود و زیان کل حاصل از فروش سهام با لحاظ کارمزد بر حسب میانگین خرید تعدیل نشده توسط سود نقدی مجمع",
  "قیمت میانگین خرید روز با لحاظ کارمزد",
  "قیمت میانگین فروش روز با لحاظ کارمزد",
  "تعداد سهام خریداری شده در روز",
  "تعداد سهام فروخته شده در روز",
  "توضیح نماد",
] as const;

const key = (header: string) => normalizeFa(header).replace(/\s+/g, " ");

/**
 * The cost basis we use: last period, with the buy fee, NOT reduced by dividends,
 * because the ledger books dividends as cash income (see GLOSSARY: بهای تمام‌شده).
 */
const COLUMNS = {
  symbol: "نام نماد",
  description: "توضیح نماد",
  quantity: "تعداد دارایی",
  pendingBonus: "تعداد سهام جایزه",
  pendingRights: "تعداد حق تقدم",
  value: "ارزش فعلی",
  close: " قیمت پایانی",
  avg: "قیمت میانگین خرید در آخرین دوره تعدیل نشده توسط سود نقدی مجمع با لحاظ کارمزد",
} as const;

export type MofidRow = {
  symbol: string;
  description: string;
  quantity: bigint;
  /** Average per share, rounded to a rial. */
  avgPriceRial: bigint;
  /** quantity x average, rounded once, so no precision is lost to the per-share rounding. */
  costRial: bigint;
  closeRial: bigint;
  /** Mofid's value: quantity x close, net of sale costs. */
  valueRial: bigint;
  pendingBonus: bigint;
  pendingRights: bigint;
};

const number = (value: ExcelJS.CellValue) => {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value.replace(/[,٬\s]/g, "")) || 0;
  if (value && typeof value === "object" && "result" in value) return Number(value.result) || 0;
  return 0;
};
const integer = (value: number) => BigInt(Math.round(value));

export async function parseMofidPortfolio(file: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  const sheet = wb.worksheets[0];
  if (!sheet) throw new Error("فایل اکسل هیچ برگه‌ای ندارد.");

  const headerRow = sheet.getRow(1).values as ExcelJS.CellValue[];
  const index = new Map<string, number>();
  headerRow.forEach((value, i) => typeof value === "string" && index.set(key(value), i));

  const missing = Object.values(COLUMNS).filter((header) => !index.has(key(header)));
  if (missing.length > 0) throw new Error(`این فایل خروجی پرتفوی مفید نیست؛ ستون‌های پیدانشده: ${missing.join("، ")}`);
  const col = (row: ExcelJS.Row, name: keyof typeof COLUMNS) => row.getCell(index.get(key(COLUMNS[name]))!).value;

  const rows: MofidRow[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const symbol = normalizeFa(String(col(row, "symbol") ?? ""));
    if (!symbol) return;
    const quantity = number(col(row, "quantity"));
    const avg = number(col(row, "avg"));
    const parsed: MofidRow = {
      symbol,
      description: normalizeFa(String(col(row, "description") ?? "")),
      quantity: integer(quantity),
      avgPriceRial: integer(avg),
      costRial: integer(quantity * avg),
      closeRial: integer(number(col(row, "close"))),
      valueRial: integer(number(col(row, "value"))),
      pendingBonus: integer(number(col(row, "pendingBonus"))),
      pendingRights: integer(number(col(row, "pendingRights"))),
    };
    if (parsed.quantity > 0n || parsed.pendingBonus > 0n || parsed.pendingRights > 0n) rows.push(parsed);
  });

  return { rows, totalValueRial: rows.reduce((sum, row) => sum + row.valueRial, 0n) };
}
