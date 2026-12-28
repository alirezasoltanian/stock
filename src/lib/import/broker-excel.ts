/**
 * Auto-detects and parses supported Iranian brokerage Excel portfolio exports
 * (currently Mofid Easy Trader and Agah «سبد سهام»).
 */
import ExcelJS from "exceljs";

import { normalizeFa } from "@/lib/market/tsetmc-parse";

import { findAgahHeaderRow, parseAgahWorksheet } from "./agah-excel";
import { parseMofidPortfolio, type MofidRow } from "./mofid-excel";

export type BrokerExcelSource = "mofid_excel" | "agah_excel";

export type BrokerExcelRow = MofidRow & {
  excluded?: boolean;
  warning?: string;
};

export type ParsedBrokerExcel = {
  source: BrokerExcelSource;
  rows: BrokerExcelRow[];
  totalValueRial: bigint;
  warnings: string[];
};

const headerKey = (header: string) =>
  normalizeFa(header)
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function hasMofidHeaders(sheet: ExcelJS.Worksheet) {
  const values = sheet.getRow(1).values as ExcelJS.CellValue[];
  const set = new Set<string>();
  for (const v of values) if (typeof v === "string") set.add(headerKey(v));
  return set.has(headerKey("نام نماد")) && set.has(headerKey("تعداد دارایی"));
}

/** Detects whether an `.xlsx` buffer is from Mofid or Agah and parses it into uniform opening-import rows. */
export async function parseBrokerPortfolioExcel(file: Uint8Array): Promise<ParsedBrokerExcel> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  if (wb.worksheets.length === 0) throw new Error("فایل اکسل هیچ برگه‌ای ندارد.");

  const firstSheet = wb.worksheets[0];
  if (hasMofidHeaders(firstSheet)) {
    const parsed = await parseMofidPortfolio(file);
    return {
      source: "mofid_excel",
      rows: parsed.rows,
      totalValueRial: parsed.totalValueRial,
      warnings: [],
    };
  }

  const agahSheet =
    wb.worksheets.find((s) => findAgahHeaderRow(s) !== null) ??
    wb.worksheets.find((s) => headerKey(s.name).includes("سبد")) ??
    firstSheet;
  if (findAgahHeaderRow(agahSheet)) {
    const parsed = parseAgahWorksheet(agahSheet);
    return {
      source: "agah_excel",
      rows: parsed.rows,
      totalValueRial: parsed.totalValueRial,
      warnings: parsed.warnings,
    };
  }

  throw new Error("فرمت این فایل اکسل پشتیبانی نمی‌شود؛ فعلاً خروجی اکسل پرتفوی کارگزاری مفید و کارگزاری آگاه («سبد سهام») پشتیبانی می‌شود.");
}
