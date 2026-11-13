import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { MOFID_HEADERS, parseMofidPortfolio } from "./mofid-excel";

/** A synthetic Mofid export: the real column layout with made-up numbers. */
async function workbook(rows: Record<string, string | number>[], headers: readonly string[] = MOFID_HEADERS) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Sheet1");
  sheet.addRow([...headers]);
  for (const row of rows) sheet.addRow(headers.map((header) => row[header] ?? 0));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const row = (symbol: string, values: Partial<Record<string, string | number>>) => ({
  "نام نماد": symbol,
  "توضیح نماد": `شرکت ${symbol}`,
  ...values,
});

const AVG = "قیمت میانگین خرید در آخرین دوره تعدیل نشده توسط سود نقدی مجمع با لحاظ کارمزد";

describe("Mofid portfolio export", () => {
  it("reads quantity, exact cost from the unadjusted average with fee, close and value", async () => {
    const file = await workbook([
      row("شبندر", { "تعداد دارایی": 1000, [AVG]: 9187.839, " قیمت پایانی": 12690, "ارزش فعلی": 12_578_328.0 }),
    ]);
    const result = await parseMofidPortfolio(file);
    expect(result.rows).toEqual([
      {
        symbol: "شبندر",
        description: "شرکت شبندر",
        quantity: 1000n,
        avgPriceRial: 9188n,
        costRial: 9_187_839n,
        closeRial: 12690n,
        valueRial: 12_578_328n,
        pendingBonus: 0n,
        pendingRights: 0n,
      },
    ]);
    expect(result.totalValueRial).toBe(12_578_328n);
  });

  it("keeps pending bonus shares and rights apart from the holding", async () => {
    const file = await workbook([
      row("تاصیکو", { "تعداد دارایی": 500, "تعداد سهام جایزه": 20, "تعداد حق تقدم": 120, [AVG]: 23641.3, " قیمت پایانی": 38410 }),
    ]);
    const [parsed] = (await parseMofidPortfolio(file)).rows;
    expect(parsed).toMatchObject({ quantity: 500n, pendingBonus: 20n, pendingRights: 120n });
  });

  it("normalizes Arabic letters in symbols", async () => {
    const file = await workbook([row("كاوه", { "تعداد دارایی": 1, [AVG]: 1 })]);
    expect((await parseMofidPortfolio(file)).rows[0].symbol).toBe("کاوه");
  });

  it("skips rows with nothing held and nothing pending", async () => {
    const file = await workbook([row("خالی", {}), row("فولاد", { "تعداد دارایی": 10, [AVG]: 5000 })]);
    expect((await parseMofidPortfolio(file)).rows.map((r) => r.symbol)).toEqual(["فولاد"]);
  });

  it("says which columns are missing when the file is not a Mofid portfolio export", async () => {
    const file = await workbook([{ نماد: "x" }], ["نماد", "تعداد"]);
    await expect(parseMofidPortfolio(file)).rejects.toThrow(/نام نماد/);
  });
});
