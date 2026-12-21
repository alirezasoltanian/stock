import { generateText, Output } from "ai";
import { z } from "zod";

import { modelFor } from "@/lib/ai/models";
import { normalizeFa } from "@/lib/market/tsetmc-parse";

export const extractedChannelSignal = z.object({
  kind: z
    .enum(["signal_buy", "signal_sell", "analysis", "news", "noise"])
    .describe(
      "'signal_buy' for explicit buy recommendation, 'signal_sell' for sell/exit/take-profit warning, 'analysis' for fundamental/technical commentary without an explicit trade call, 'news' for market/Codal news, 'noise' for ads, greetings, or unrelated chatter.",
    ),
  symbols: z.array(z.string()).describe("All Iranian stock/ETF Persian tickers mentioned (e.g. فولاد, شبندر, عیار)"),
  primarySymbol: z.string().nullable().describe("Main ticker the message is about, or null"),
  entryPriceRial: z.number().nullable().describe("Stated buy/sell entry price converted to RIAL (multiply toman by 10), or null"),
  targetPriceRial: z.number().nullable().describe("Stated target price in RIAL, or null"),
  stopLossRial: z.number().nullable().describe("Stated stop-loss price in RIAL, or null"),
  summary: z.string().describe("Crisp 1-2 sentence Persian summary of the core claim, target, and reasoning"),
});

export type ExtractedChannelSignal = z.infer<typeof extractedChannelSignal>;

const EXTRACT_INSTRUCTIONS = `تو تحلیلگر استخراج ساختاریافتهٔ پیام‌های کانال‌های بورس ایران هستی.
محتوا می‌تواند متن فارسی، عکس چارت تکنیکال، فایل PDF یا پیام صوتی مستقیم باشد.
قواعد:
- نمادهای بورس ایران را دقیق و با حروف فارسی استاندارد (ی و ک فارسی) بنویس.
- اگر قیمت به تومان نوشته شده بود (مثلاً «۵۲۰ تومان»)، در خروجی به ریال تبدیل کن (× ۱۰). اگر مطمئن نیستی یا عددی گفته نشده، null بگذار.
- پیام‌های تبلیغاتی، معرفی دوره، خوش‌آمدگویی یا بی‌ربط به بازار را حتماً kind = 'noise' بزن.
- خلاصه (summary) را کوتاه، بی‌طرفانه و ۱ تا ۲ جملهٔ فارسی بنویس.`;

/** Reads a channel message (text + optional native image/audio/PDF attachment) directly via the multimodal model. */
export async function extractChannelSignal(input: {
  text?: string;
  media?: { bytes: Uint8Array; mediaType: string };
}): Promise<ExtractedChannelSignal> {
  const content: ({ type: "text"; text: string } | { type: "file"; data: Uint8Array; mediaType: string })[] = [];
  if (input.text?.trim()) {
    content.push({ type: "text", text: `متن پیام کانال:\n${input.text.trim()}` });
  } else {
    content.push({ type: "text", text: "محتوای فایل/تصویر/ویس پیوست‌شده از کانال بورسی را تحلیل و استخراج کن." });
  }
  if (input.media) {
    content.push({ type: "file", data: input.media.bytes, mediaType: input.media.mediaType });
  }

  const { output } = await generateText({
    model: modelFor("vision"),
    system: EXTRACT_INSTRUCTIONS,
    output: Output.object({ schema: extractedChannelSignal }),
    messages: [{ role: "user", content }],
  });

  return {
    ...output,
    symbols: [...new Set(output.symbols.map((s) => normalizeFa(s)).filter(Boolean))],
    primarySymbol: output.primarySymbol ? normalizeFa(output.primarySymbol) : null,
  };
}
