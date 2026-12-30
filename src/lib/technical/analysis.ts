import { eq } from "drizzle-orm";
import { z } from "zod";
import { instrument, marketBarSync } from "@/db/schema";
import type { Db } from "@/db/types";
import { revisions } from "@/lib/market/bar-service";
import { adjustedBars, type MarketBar } from "@/lib/market/technical-bars";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { indicator } from "./contracts";
import { calculate, describeIndicator } from "./indicators";

export const technicalQuery = z.strictObject({
  symbol: z.string().trim().min(1).max(45),
  basis: z.enum(["raw-close", "adjusted-close"]),
  through: z.iso.date().optional(),
  sessions: z.int().min(1).max(60).default(5),
  indicators: z.array(indicator).max(8).default([]),
});
type Query = z.infer<typeof technicalQuery>;

export function analyzeBars(history: MarketBar[], query: Query) {
  const rows = history.filter((b) => b.final && (!query.through || b.date <= query.through));
  const adjusted = query.basis === "adjusted-close";
  // Never cross an unverified adjustment or use a factor after the requested day.
  const start = adjusted
    ? rows.findLastIndex((b) => b.quality !== "valid") + 1
    : Math.max(
        0,
        rows.findLastIndex((b, i) => i > 0 && b.yesterday !== rows[i - 1].price),
      );
  const tail = rows.slice(start);
  if (!tail.length) return { error: "جلسهٔ نهایی و قابل اتکا برای این مبنا موجود نیست.", basis: query.basis };
  const bars = adjusted ? adjustedBars(tail, false) : tail;
  const samples = bars.map((b) => ({
    time: Date.parse(b.date),
    high: b.high,
    low: b.low,
    volume: b.volume,
    close: b.price,
  }));
  const indicators = query.indicators.map((spec) => {
    const info = describeIndicator(spec);
    const results = calculate(samples, spec);
    const latest = results.at(-1)!;
    const length = Math.max(21, info.minimum);
    const recent = length < samples.length ? calculate(samples.slice(-length), spec).at(-1)?.values : null;
    const difference: Record<string, number> = {};
    if (recent && latest.values)
      for (const [key, value] of Object.entries(latest.values)) difference[key] = Math.abs(value - recent[key]);
    return {
      ...info,
      missing: Math.max(0, info.minimum - samples.length),
      sensitivity: Object.keys(difference).length ? { recentSessions: length, absoluteDifference: difference } : null,
      warning: spec.name === "RSI" && difference.value >= 1 ? "حساس به طول سابقه" : null,
      readings: results
        .slice(-query.sessions)
        .map(({ time, values, reason }) => ({ day: new Date(time).toISOString().slice(0, 10), values, reason })),
    };
  });
  return {
    version: 2,
    timeframe: "1D",
    basis: query.basis,
    priceUnit: "IRR",
    volumeBasis: "raw",
    historyStart: bars[0].date,
    samples: bars.length,
    asOf: bars.at(-1)!.date,
    truncatedAtGap: start > 0,
    indicators,
    candles: bars
      .slice(-query.sessions)
      .map(({ date, open, high, low, price, last, volume }) => ({ date, open, high, low, close: price, last, volume })),
  };
}

export async function readTechnical(db: Db, input: z.input<typeof technicalQuery>) {
  const query = technicalQuery.parse(input);
  const symbol = normalizeFa(query.symbol);
  const matches = await db
    .select({ code: instrument.insCode })
    .from(instrument)
    .where(eq(instrument.symbol, symbol))
    .limit(2);
  if (matches.length !== 1) return { symbol, error: "نماد یکتا در داده‌های ذخیره‌شده موجود نیست." };
  const code = matches[0].code;
  const sync = () => db.select().from(marketBarSync).where(eq(marketBarSync.insCode, code));
  const [before] = await sync();
  if (!before?.complete) return { symbol, error: "دریافت تاریخچه کامل نشده است." };
  const rows = await revisions(db, code);
  const [after] = await sync();
  if (
    !after?.complete ||
    +before.checkedAt !== +after.checkedAt ||
    rows.findLast((r) => r.data.final)?.day !== after.lastDay
  )
    return { symbol, error: "تاریخچه در حال تغییر است. دوباره بررسی کنید." };
  return {
    symbol,
    code,
    checkedAt: after.checkedAt.toISOString(),
    issue: after.issue,
    ...analyzeBars(
      rows.map((r) => r.data),
      query,
    ),
  };
}
