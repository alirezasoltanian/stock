/**
 * Reads a broker portfolio screenshot with the vision model, then turns the reading
 * into import rows with plain code. The model only transcribes; it never decides costs.
 */
import { generateText, Output } from "ai";
import { z } from "zod";

import { modelFor } from "@/lib/ai/models";
import { normalizeFa } from "@/lib/market/tsetmc-parse";

import type { ImportRow } from "@/lib/proposals/service";

export const screenshotExtraction = z.object({
  broker: z.string().nullable().describe("Broker or platform name if visible, e.g. مفید, آگاه"),
  pageKind: z
    .enum(["portfolio", "watchlist", "orders", "account_statement", "other"])
    .describe("What the screenshot shows. Only 'portfolio' lists the holdings of the account."),
  priceColumn: z
    .enum(["average_buy", "break_even", "none"])
    .describe(
      "Which per-share cost column was read: 'average_buy' for میانگین خرید/قیمت خرید, 'break_even' for قیمت سربه‌سر/سر به سر, 'none' if neither is visible.",
    ),
  cashRial: z.number().nullable().describe("Account cash balance in rial (مانده), not buying power (قدرت خرید). Null if not visible."),
  rowsCutOff: z.boolean().describe("True if the holdings list is scrolled or cut so some rows are not visible."),
  rows: z.array(
    z.object({
      symbol: z.string().describe("Ticker exactly as shown, Persian letters"),
      quantity: z.number().describe("Shares held (تعداد). Without thousands separators."),
      price: z.number().nullable().describe("The per-share cost from the column named in priceColumn"),
      pendingBonus: z.number().describe("Bonus shares shown on a separate line marked جایزه, else 0"),
      valueRial: z.number().nullable().describe("Current value (ارزش فعلی) in rial if shown"),
    }),
  ),
  notes: z.array(z.string()).describe("Anything uncertain, in Persian"),
});

export type ScreenshotExtraction = z.infer<typeof screenshotExtraction>;

const INSTRUCTIONS = `You transcribe Iranian stock broker screenshots (Mofid Easy Trader, Agah Online, and others) into JSON.
Rules:
- Copy numbers exactly; drop thousands separators; Persian digits become ASCII digits.
- Read only what is visible. Never guess a value; use null when a cell is not readable.
- If a row is cut off and its symbol is not fully visible, leave the whole row out and set rowsCutOff to true. Never guess a symbol.
- A holding may show a second line labelled «جایزه» with its own quantity: put that quantity in pendingBonus, not in quantity.
- Columns: تعداد = quantity; قیمت سربه‌سر = break_even; میانگین خرید = average_buy; ارزش فعلی = value; مانده = cash balance; قدرت خرید is NOT cash.
- If the page is a watchlist (دیده‌بان) or order form, set pageKind accordingly and return no rows.`;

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
