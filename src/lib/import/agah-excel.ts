/**
 * Reads the portfolio export of Agah brokerage (اکسل «سبد سهام» کارگزاری آگاه).
 * Columns are found by normalized Persian header name, so reordered columns still work.
 */
import ExcelJS from "exceljs";

import { formatNumberFa } from "@/lib/format";
import { normalizeFa } from "@/lib/market/tsetmc-parse";

/** Standard 19 headers of Agah's "سبد سهام" export. */
export const AGAH_HEADERS = [
  "ردیف",
  "نام اوراق",
  "نماد",
  "تعداد",
  "تعداد سپرده گذاری",
  "قیمت سر به سر فروش (ریال)",
  "میانگین قیمت تمام شده (ریال)",
  "بهای تمام شده (ریال)",
  "درصد در سبد(بهای تمام شده)",
  "قیمت روز (ریال)",
  "ارزش روز (ریال)",
  "درصد در سبد(ارزش روز)",
  "سود/زیان تحقق نیافته (ریال)",
  "درصد سود/زیان تحقق نیافته",
  "آخرین سود تقسیمی (ریال)",
  "سود/زیان فروش",
  "ارزش تضمین",
  "وضعیت نماد",
  "تراکنش دستی",
] as const;

const headerKey = (header: string) =>
  normalizeFa(header)
    .replace(/\u200c/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const REQUIRED_COLUMNS = {
  symbol: "نماد",
  quantity: "تعداد",
  avg: "میانگین قیمت تمام شده (ریال)",
} as const;

const OPTIONAL_COLUMNS = {
  description: "نام اوراق",
  depositaryQuantity: "تعداد سپرده گذاری",
  cost: "بهای تمام شده (ریال)",
  close: "قیمت روز (ریال)",
  value: "ارزش روز (ریال)",
} as const;

export type AgahRow = {
  symbol: string;
  description: string;
  quantity: bigint;
  depositaryQuantity: bigint | null;
  avgPriceRial: bigint;
  costRial: bigint;
  closeRial: bigint;
  valueRial: bigint;
  pendingBonus: bigint;
  pendingRights: bigint;
  excluded: boolean;
  warning?: string;
};

function parseCellNumber(value: ExcelJS.CellValue): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const ascii = value
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[,٬،\s]/g, "");
    const n = Number(ascii);
    return Number.isFinite(n) ? n : 0;
  }
  if (value && typeof value === "object" && "result" in value) {
    return parseCellNumber(value.result as ExcelJS.CellValue);
  }
  return 0;
}

const integer = (value: number) => BigInt(Math.round(value));

const SUMMARY_SYMBOLS = new Set(["جمع", "جمع کل", "مجموع", "کل"]);

function extractHeaderMap(row: ExcelJS.Row) {
  const values = row.values as ExcelJS.CellValue[];
  const map = new Map<string, number>();
  values.forEach((value, idx) => {
    if (typeof value === "string") map.set(headerKey(value), idx);
  });
  return map;
}

export function findAgahHeaderRow(sheet: ExcelJS.Worksheet): { rowNumber: number; index: Map<string, number> } | null {
  const maxScan = Math.min(sheet.rowCount, 5);
  for (let rowNumber = 1; rowNumber <= maxScan; rowNumber++) {
    const index = extractHeaderMap(sheet.getRow(rowNumber));
    const hasAll = Object.values(REQUIRED_COLUMNS).every((header) => index.has(headerKey(header)));
    if (hasAll) return { rowNumber, index };
  }
  return null;
}

export function parseAgahWorksheet(sheet: ExcelJS.Worksheet) {
  const found = findAgahHeaderRow(sheet);
  if (!found) {
    const firstRow = extractHeaderMap(sheet.getRow(1));
    const missing = Object.values(REQUIRED_COLUMNS).filter((header) => !firstRow.has(headerKey(header)));
    throw new Error(`این فایل خروجی پرتفوی آگاه نیست؛ ستون‌های پیدانشده: ${missing.join("، ")}`);
  }

  const { rowNumber: headerRowNumber, index } = found;
  const col = (row: ExcelJS.Row, header: string) => {
    const i = index.get(headerKey(header));
    return i === undefined ? undefined : row.getCell(i).value;
  };
  const hasDepositary = index.has(headerKey(OPTIONAL_COLUMNS.depositaryQuantity));

  const rows: AgahRow[] = [];
  const zeroDepositarySymbols: string[] = [];
  const mismatchDepositaryDetails: string[] = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRowNumber) return;
    const rawSymbol = col(row, REQUIRED_COLUMNS.symbol);
    const symbol = normalizeFa(String(rawSymbol ?? ""));
    if (!symbol || SUMMARY_SYMBOLS.has(symbol)) return;

    const quantityNum = parseCellNumber(col(row, REQUIRED_COLUMNS.quantity));
    const quantity = integer(quantityNum);
    if (quantity <= 0n) return;

    const avgNum = parseCellNumber(col(row, REQUIRED_COLUMNS.avg));
    const costNum = parseCellNumber(col(row, OPTIONAL_COLUMNS.cost));
    const costRial = costNum > 0 ? integer(costNum) : integer(quantityNum * avgNum);
    const avgPriceRial = avgNum > 0 ? integer(avgNum) : quantity > 0n ? costRial / quantity : 0n;
    const closeRial = integer(parseCellNumber(col(row, OPTIONAL_COLUMNS.close)));
    const valueRial = integer(parseCellNumber(col(row, OPTIONAL_COLUMNS.value)));

    const depositaryQuantity = hasDepositary ? integer(parseCellNumber(col(row, OPTIONAL_COLUMNS.depositaryQuantity))) : null;
    const isZeroDepositary = depositaryQuantity !== null && depositaryQuantity === 0n;

    if (isZeroDepositary) {
      zeroDepositarySymbols.push(symbol);
    } else if (depositaryQuantity !== null && depositaryQuantity !== quantity) {
      mismatchDepositaryDetails.push(
        `${symbol} (تعداد: ${formatNumberFa(quantity)}، سپرده‌گذاری: ${formatNumberFa(depositaryQuantity)})`,
      );
    }

    rows.push({
      symbol,
      description: normalizeFa(String(col(row, OPTIONAL_COLUMNS.description) ?? "")),
      quantity,
      depositaryQuantity,
      avgPriceRial,
      costRial,
      closeRial,
      valueRial,
      pendingBonus: 0n,
      pendingRights: 0n,
      excluded: isZeroDepositary,
      ...(isZeroDepositary
        ? {
            warning:
              "تعداد سپرده‌گذاری این نماد در فایل آگاه صفر است (احتمالاً حق تقدم تبدیل‌نشده، تغییر کارگزار ناظر یا نماد متوقف)؛ به‌طور پیش‌فرض کنار گذاشته شد — در صورت نیاز تیکش را بزنید.",
          }
        : {}),
    });
  });

  const warnings: string[] = [];
  if (zeroDepositarySymbols.length > 0) {
    warnings.push(
      `${formatNumberFa(zeroDepositarySymbols.length)} ردیف در فایل آگاه «تعداد سپرده‌گذاری = ۰» داشت (${zeroDepositarySymbols.join("، ")}) و به‌طور پیش‌فرض تیک‌نخورده (کنارگذاشته) شد؛ در صورت نیاز می‌توانید تیک هرکدام را بزنید.`,
    );
  }
  if (mismatchDepositaryDetails.length > 0) {
    warnings.push(
      `در ${formatNumberFa(mismatchDepositaryDetails.length)} نماد بین «تعداد» و «تعداد سپرده‌گذاری» اختلاف بود (${mismatchDepositaryDetails.join("، ")})؛ مقدار ستون «تعداد» مطابق ارزش روز آگاه خوانده شد.`,
    );
  }

  const totalValueRial = rows.filter((r) => !r.excluded).reduce((sum, row) => sum + row.valueRial, 0n);

  return { rows, totalValueRial, warnings };
}

export async function parseAgahPortfolio(file: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  const sheet = wb.worksheets.find((s) => headerKey(s.name).includes("سبد")) ?? wb.worksheets[0];
  if (!sheet) throw new Error("فایل اکسل هیچ برگه‌ای ندارد.");
  return parseAgahWorksheet(sheet);
}
