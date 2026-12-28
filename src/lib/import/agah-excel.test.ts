import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { AGAH_HEADERS, parseAgahPortfolio } from "./agah-excel";
import { parseBrokerPortfolioExcel } from "./broker-excel";
import { MOFID_HEADERS } from "./mofid-excel";

async function agahWorkbook(
  rows: Record<string, string | number>[],
  options: { sheetName?: string; headers?: readonly string[] } = {},
) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(options.sheetName ?? "سبد سهام");
  const headers = options.headers ?? AGAH_HEADERS;
  sheet.addRow([...headers]);
  for (const row of rows) sheet.addRow(headers.map((h) => row[h] ?? 0));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("Agah portfolio export & unified broker Excel detection", () => {
  it("parses Agah rows using exact cost, average, value, and warns on depositary mismatch", async () => {
    const file = await agahWorkbook([
      {
        "ردیف": 1,
        "نام اوراق": "ملی صنایع مس ایران",
        "نماد": "فملی",
        "تعداد": 16463,
        "تعداد سپرده گذاری": 16483,
        "میانگین قیمت تمام شده (ریال)": 1158.0,
        "بهای تمام شده (ریال)": 19065261.0,
        "قیمت روز (ریال)": 31930,
        "ارزش روز (ریال)": 521670731.0,
      },
      {
        "ردیف": 2,
        "نام اوراق": "سیمان فارس نو",
        "نماد": "سفانو",
        "تعداد": 3250,
        "تعداد سپرده گذاری": 3250,
        "میانگین قیمت تمام شده (ریال)": 60513.0,
        "بهای تمام شده (ریال)": 196665770.0,
        "قیمت روز (ریال)": 95230,
        "ارزش روز (ریال)": 306773922.0,
      },
    ]);

    const parsed = await parseAgahPortfolio(file);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      symbol: "فملی",
      description: "ملی صنایع مس ایران",
      quantity: 16463n,
      depositaryQuantity: 16483n,
      avgPriceRial: 1158n,
      costRial: 19065261n,
      closeRial: 31930n,
      valueRial: 521670731n,
      excluded: false,
    });
    expect(parsed.rows[1]).toMatchObject({
      symbol: "سفانو",
      quantity: 3250n,
      excluded: false,
    });
    expect(parsed.totalValueRial).toBe(521670731n + 306773922n);
    expect(parsed.warnings.some((w) => w.includes("فملی"))).toBe(true);
  });

  it("reads rows with zero depositary quantity as excluded by default with an explanatory warning", async () => {
    const file = await agahWorkbook([
      {
        "ردیف": 1,
        "نام اوراق": "کویر تایر",
        "نماد": "پکویر",
        "تعداد": 61835,
        "تعداد سپرده گذاری": 61835,
        "میانگین قیمت تمام شده (ریال)": 3588,
        "بهای تمام شده (ریال)": 221852563,
        "قیمت روز (ریال)": 7730,
        "ارزش روز (ریال)": 473778286,
      },
      {
        "ردیف": 2,
        "نام اوراق": "ح. کویر تایر",
        "نماد": "پکویرح",
        "تعداد": 49063,
        "تعداد سپرده گذاری": 0,
        "میانگین قیمت تمام شده (ریال)": 2634,
        "بهای تمام شده (ریال)": 129233264,
        "قیمت روز (ریال)": 6800,
        "ارزش روز (ریال)": 0,
      },
      {
        "ردیف": 3,
        "نام اوراق": "گسترش سوخت سبززاگرس",
        "نماد": "شگستر",
        "تعداد": 35050,
        "تعداد سپرده گذاری": 0,
        "میانگین قیمت تمام شده (ریال)": 1255,
        "بهای تمام شده (ریال)": 43998621,
        "قیمت روز (ریال)": 3980,
        "ارزش روز (ریال)": 0,
      },
    ]);

    const unified = await parseBrokerPortfolioExcel(file);
    expect(unified.source).toBe("agah_excel");
    expect(unified.rows).toHaveLength(3);
    expect(unified.rows[0].excluded).toBe(false);
    expect(unified.rows[1]).toMatchObject({ symbol: "پکویرح", quantity: 49063n, excluded: true });
    expect(unified.rows[1].warning).toContain("تعداد سپرده‌گذاری");
    expect(unified.rows[2]).toMatchObject({ symbol: "شگستر", quantity: 35050n, excluded: true });
    expect(unified.totalValueRial).toBe(473778286n);
    expect(unified.warnings.some((w) => w.includes("پکویرح") && w.includes("شگستر"))).toBe(true);
  });

  it("handles Arabic Yeh in Agah headers (ريال instead of ریال)", async () => {
    const arabicHeaders = AGAH_HEADERS.map((h) => h.replace(/ریال/g, "ريال"));
    const file = await agahWorkbook(
      [
        {
          "ردیف": 1,
          "نام اوراق": "توسعه معادن",
          "نماد": "ومعادن",
          "تعداد": 46321,
          "تعداد سپرده گذاری": 46321,
          "میانگین قیمت تمام شده (ريال)": 4326,
          "بهای تمام شده (ريال)": 200384584,
          "قیمت روز (ريال)": 5630,
          "ارزش روز (ريال)": 258492303,
        },
      ],
      { headers: arabicHeaders },
    );

    const parsed = await parseBrokerPortfolioExcel(file);
    expect(parsed.source).toBe("agah_excel");
    expect(parsed.rows[0]).toMatchObject({
      symbol: "ومعادن",
      quantity: 46321n,
      avgPriceRial: 4326n,
      costRial: 200384584n,
      valueRial: 258492303n,
      excluded: false,
    });
  });

  it("auto-detects Mofid exports alongside Agah exports and rejects unknown spreadsheets", async () => {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet("Sheet1");
    sheet.addRow([...MOFID_HEADERS]);
    const avgCol = "قیمت میانگین خرید در آخرین دوره تعدیل نشده توسط سود نقدی مجمع با لحاظ کارمزد";
    const rowData: Record<string, string | number> = {
      "نام نماد": "فولاد",
      "توضیح نماد": "فولاد مبارکه",
      "تعداد دارایی": 1000,
      [avgCol]: 5000,
      " قیمت پایانی": 6000,
      "ارزش فعلی": 5_950_000,
    };
    sheet.addRow(MOFID_HEADERS.map((h) => rowData[h] ?? 0));
    const mofidBytes = new Uint8Array(await wb.xlsx.writeBuffer());

    const detected = await parseBrokerPortfolioExcel(mofidBytes);
    expect(detected.source).toBe("mofid_excel");
    expect(detected.rows[0].symbol).toBe("فولاد");

    const unknownWb = new ExcelJS.Workbook();
    const unknownSheet = unknownWb.addWorksheet("Random");
    unknownSheet.addRow(["ستون۱", "ستون۲"]);
    unknownSheet.addRow(["الف", 123]);
    const unknownBytes = new Uint8Array(await unknownWb.xlsx.writeBuffer());

    await expect(parseBrokerPortfolioExcel(unknownBytes)).rejects.toThrow(/آگاه/);
  });
});
