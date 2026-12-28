/**
 * Reads a broker portfolio screenshot with the vision model, then turns the reading
 * into import rows with plain code. The model only transcribes; it never decides costs.
 */
import { generateText, Output } from "ai";
import { z } from "zod";

import { modelFor } from "@/lib/ai/models";
import { jalaliToIso } from "@/lib/dates";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { normalizeTradeTime } from "@/lib/proposals/duplicate-match";

import type { ImportRow } from "@/lib/proposals/service";

export const screenshotExtraction = z.object({
  broker: z.string().nullable().describe("Broker or platform name if visible, e.g. مفید, آگاه"),
  pageKind: z
    .enum(["portfolio", "trades", "watchlist", "orders", "account_statement", "other"])
    .describe(
      "What the screenshot shows: 'portfolio' for account holdings, 'trades' for executed buy/sell trades or confirmations, 'orders' for an order list (which may include executed orders), 'watchlist', 'account_statement', or 'other'.",
    ),
  priceColumn: z
    .enum(["average_buy", "break_even", "none"])
    .describe(
      "Which per-share cost column was read for portfolio rows: 'average_buy' for میانگین خرید/قیمت خرید, 'break_even' for قیمت سربه‌سر/سر به سر, 'none' if neither is visible.",
    ),
  cashRial: z.number().nullable().describe("Account cash balance in rial (مانده), not buying power (قدرت خرید). Null if not visible."),
  rowsCutOff: z.boolean().describe("True if the list is scrolled or cut so some rows are not visible."),
  rows: z.array(
    z.object({
      symbol: z.string().describe("Ticker exactly as shown, Persian letters"),
      quantity: z.number().describe("Shares held (تعداد). Without thousands separators."),
      price: z.number().nullable().describe("The per-share cost from the column named in priceColumn"),
      pendingBonus: z.number().describe("Bonus shares shown on a separate line marked جایزه, else 0"),
      valueRial: z.number().nullable().describe("Current value (ارزش فعلی) in rial if shown"),
    }),
  ),
  trades: z
    .array(
      z.object({
        symbol: z.string().describe("Ticker exactly as shown, Persian letters"),
        side: z.enum(["buy", "sell"]).describe("خرید = buy, فروش = sell"),
        quantity: z.number().describe("Executed share quantity (تعداد / حجم انجام‌شده). Use 0 for unexecuted or cancelled orders."),
        priceRial: z.number().nullable().describe("Execution price per share in rial (قیمت / میانگین قیمت انجام‌شده)"),
        dateJalali: z.string().nullable().describe("Jalali trade date as YYYY/MM/DD if visible (e.g. 1405/08/22), else null"),
        time: z.string().nullable().optional().describe("Order or trade execution time as HH:MM:SS or HH:MM if visible (e.g. 10:10:57), else null"),
        feeRial: z.number().nullable().describe("Brokerage fee in rial if shown separately, else null"),
        taxRial: z.number().nullable().describe("Sale tax in rial if shown separately, else null"),
      }),
    )
    .default([]),
  notes: z.array(z.string()).describe("Anything uncertain, in Persian"),
});

export type ScreenshotExtraction = z.infer<typeof screenshotExtraction>;

const INSTRUCTIONS = `You transcribe Iranian stock broker screenshots (Mofid Easy Trader, Agah Online, and others) into JSON.
Rules:
- Copy numbers exactly; drop thousands separators; Persian digits become ASCII digits. Pay special attention to digits in Jalali dates (e.g. 09 vs 06).
- Read only what is visible. Never guess a value; use null when a cell is not readable.
- If a row is cut off and its symbol is not fully visible, leave the whole row out and set rowsCutOff to true. Never guess a symbol.
- For portfolio holdings pages: set pageKind to 'portfolio', fill rows, leave trades empty. A holding may show a second line labelled «جایزه» with its own quantity: put that quantity in pendingBonus, not in quantity. Columns: تعداد = quantity; قیمت سربه‌سر = break_even; میانگین خرید = average_buy; ارزش فعلی = value; مانده = cash balance; قدرت خرید is NOT cash.
- For executed trades pages (معاملات انجام‌شده / گزارش معاملات / تاییدیه معامله / تاریخچه خرید و فروش): set pageKind to 'trades', fill trades (including execution time in HH:MM:SS or HH:MM if visible), leave rows empty.
- For order lists (سفارش‌ها / سفارش‌های امروز / تاریخچه سفارشات): set pageKind to 'orders', leave rows empty, and only include orders with status «انجام شده» (or executed volume حجم انجام‌شده > 0) in trades, using the executed quantity (not ordered quantity), and copy each order's execution time into time when visible. Strictly skip any order whose status is «حذف شده» (deleted), «منقضی شده» (expired), «ویرایش» (edited/replaced), «لغو شده» (cancelled), «رد شده» (rejected), or untouched open orders. If an order row at the very top or bottom edge is cut off so its status is not visible, skip that row and set rowsCutOff to true. In Iranian broker UIs (like Mofid Easy Trader), a single compact order row may omit the word خرید/فروش and indicate side by color: a green side bar or green price text means 'buy', and a red side bar or red price text means 'sell'; a label like "40,000 (100%)" means 40000 shares executed.
- If the page is a watchlist (دیده‌بان) or blank order entry form, set pageKind accordingly and return empty rows and trades.`;

export async function readScreenshot(image: Uint8Array, mediaType: string) {
  const { output } = await generateText({
    model: modelFor("vision"),
    system: INSTRUCTIONS,
    output: Output.object({ schema: screenshotExtraction }),
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Transcribe this screenshot." },
          { type: "file", data: image, mediaType },
        ],
      },
    ],
  });
  return output;
}

/** Sale cost (fee + tax) brokers remove when quoting a stock break-even price. */
const SALE_COST = { numerator: 88n, denominator: 10_000n };

const toRial = (value: number) => BigInt(Math.round(value));

export function screenshotToImport(reading: ScreenshotExtraction) {
  const warnings: string[] = [...reading.notes];
  if (reading.pageKind !== "portfolio") warnings.push("این تصویر صفحه‌ی پرتفوی نیست؛ ردیفی از آن خوانده نشد.");
  if (reading.rowsCutOff) warnings.push("همه‌ی ردیف‌ها در تصویر دیده نمی‌شوند؛ بقیه را با تصویر دیگر یا خروجی اکسل بفرستید.");
  if (reading.priceColumn === "break_even") {
    warnings.push(
      "تصویر قیمت سربه‌سر را نشان می‌دهد، نه میانگین خرید. بهای تمام‌شده از آن با کسر ۰٫۸۸٪ هزینه‌ی فروش ساخته شد و احتمالاً با سود نقدی تعدیل شده است؛ خروجی اکسل دقیق‌تر است.",
    );
  }

  const rows: ImportRow[] = [];
  for (const row of reading.pageKind === "portfolio" ? reading.rows : []) {
    const symbol = normalizeFa(row.symbol);
    if (!(row.quantity > 0) || row.price === null || !(row.price > 0)) {
      if (row.quantity > 0) warnings.push(`قیمت ${symbol} خوانده نشد؛ این ردیف کنار گذاشته شد.`);
      continue;
    }
    // Keep three decimals of the per-share figure before multiplying, then round once.
    const perShareMilli = BigInt(Math.round(row.price * 1000));
    const quantity = toRial(row.quantity);
    let costMilli = perShareMilli * quantity;
    if (reading.priceColumn === "break_even") {
      costMilli = (costMilli * (SALE_COST.denominator - SALE_COST.numerator)) / SALE_COST.denominator;
    }
    const costRial = (costMilli + 500n) / 1000n;
    rows.push({
      symbol,
      quantity,
      avgPriceRial: (costRial * 2n + quantity) / (quantity * 2n),
      costRial,
      valueRial: row.valueRial === null ? undefined : toRial(row.valueRial),
      pendingBonus: toRial(row.pendingBonus),
      pendingRights: 0n,
    });
  }

  return { rows, cashRial: reading.cashRial === null ? null : toRial(reading.cashRial), warnings };
}

export type ExtractedTradeRow = {
  symbol: string;
  side: "buy" | "sell";
  quantity: bigint;
  priceRial: bigint;
  date: string;
  executedTime: string | null;
  feeRial: bigint | null;
  taxRial: bigint | null;
};

export function screenshotToTrades(reading: ScreenshotExtraction, fallbackDate: string) {
  const warnings: string[] = [...reading.notes];
  const tradePage = reading.pageKind === "trades" || reading.pageKind === "orders";
  if (!tradePage) warnings.push("این تصویر صفحه‌ی معامله نیست؛ معامله‌ای از آن خوانده نشد.");
  if (reading.pageKind === "orders") {
    warnings.push("این تصویر فهرست سفارش‌هاست؛ قبل از تأیید مطمئن شوید همه‌ی ردیف‌ها واقعاً انجام شده‌اند و حجم انجام‌شده درست است.");
  }
  if (reading.rowsCutOff) warnings.push("همه‌ی ردیف‌ها در تصویر دیده نمی‌شوند؛ بقیه را با تصویر دیگر بفرستید.");

  const trades: ExtractedTradeRow[] = [];
  let missingDateWarned = false;
  for (const row of tradePage ? reading.trades : []) {
    const symbol = normalizeFa(row.symbol);
    if (!(row.quantity > 0) || row.priceRial === null || !(row.priceRial > 0)) {
      if (row.quantity > 0) warnings.push(`قیمت معامله‌ی ${symbol} خوانده نشد؛ این ردیف کنار گذاشته شد.`);
      continue;
    }
    const parsedDate = row.dateJalali ? jalaliToIso(row.dateJalali) : null;
    if (!parsedDate && !missingDateWarned) {
      warnings.push("تاریخ بعضی معامله‌ها در تصویر دیده نشد و تاریخ امروز گذاشته شد؛ قبل از تأیید تاریخ را چک کنید.");
      missingDateWarned = true;
    }
    trades.push({
      symbol,
      side: row.side,
      quantity: toRial(row.quantity),
      priceRial: toRial(row.priceRial),
      date: parsedDate ?? fallbackDate,
      executedTime: normalizeTradeTime(row.time),
      feeRial: row.feeRial !== null && row.feeRial >= 0 ? toRial(row.feeRial) : null,
      taxRial: row.taxRial !== null && row.taxRial >= 0 ? toRial(row.taxRial) : null,
    });
  }

  return { trades, warnings };
}
