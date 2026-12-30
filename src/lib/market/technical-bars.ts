import { z } from "zod";
import { dEvenToIso, tehranDate } from "@/lib/dates";

const amount = z.number().finite().nonnegative();
const daily = z.object({
  closingPriceDaily: z.array(
    z.object({
      dEven: z.int(),
      priceFirst: amount,
      priceMax: amount,
      priceMin: amount,
      pClosing: amount,
      pDrCotVal: amount,
      priceYesterday: amount,
      qTotTran5J: z.int().nonnegative(),
      zTotTran: z.int().nonnegative(),
      qTotCap: z.string().regex(/^\d+$/),
    }),
  ),
});
export type Factor = {
  source: "priceAdjust" | "shareChange";
  eventDay: string;
  numerator: number;
  denominator: number;
};
export type MarketBar = {
  date: string;
  open: number;
  high: number;
  low: number;
  price: number;
  last: number;
  yesterday: number;
  volume: number;
  turnover: string;
  trades: number;
  final: boolean;
  quality: "valid" | "gap" | "pending";
  factor: Factor | null;
};
export function parseBars(raw: string, now: Date) {
  const today = tehranDate(now);
  const closed =
    Number(
      new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", hour: "2-digit", hourCycle: "h23" }).format(now),
    ) >= 13;
  // Keep turnover as decimal text even above Number.MAX_SAFE_INTEGER.
  const body = JSON.parse(raw.replace(/("qTotCap"\s*:\s*)(\d+)(?:\.0+)?(?=\s*[,}])/g, '$1"$2"'));
  const byDate = new Map<string, MarketBar>();
  for (const r of daily.parse(body).closingPriceDaily) {
    if (!r.qTotTran5J || !r.zTotTran) continue;
    const date = z.iso.date().parse(dEvenToIso(r.dEven));
    if (date > today) continue;
    const final = date < today || closed;
    const bar: MarketBar = {
      date,
      open: Math.round(r.priceFirst),
      high: Math.round(r.priceMax),
      low: Math.round(r.priceMin),
      price: Math.round(r.pClosing),
      last: Math.round(r.pDrCotVal),
      yesterday: Math.round(r.priceYesterday),
      volume: r.qTotTran5J,
      turnover: r.qTotCap,
      trades: r.zTotTran,
      final,
      quality: final ? "valid" : "pending",
      factor: null,
    };
    if (!bar.price || !bar.low || bar.low > Math.min(bar.open, bar.last) || bar.high < Math.max(bar.open, bar.last))
      throw new Error(
        `Invalid OHLC on ${date}: open=${bar.open}, high=${bar.high}, low=${bar.low}, close=${bar.price}, last=${bar.last}`,
      );
    if (byDate.has(date) && JSON.stringify(byDate.get(date)) !== JSON.stringify(bar))
      throw new Error("Conflicting session");
    byDate.set(date, bar);
  }
  return [...byDate.values()].toSorted((a, b) => a.date.localeCompare(b.date));
}

const dividend = z.object({
  priceAdjust: z.array(z.object({ dEven: z.int(), pClosing: amount, pClosingNotAdjusted: amount })),
});
const capital = z.object({
  instrumentShareChange: z.array(z.object({ dEven: z.int(), numberOfShareNew: amount, numberOfShareOld: amount })),
});
export function factors(dividends: string, shares: string): Factor[] {
  return [
    ...dividend
      .parse(JSON.parse(dividends))
      .priceAdjust.map((r) => ({
        source: "priceAdjust" as const,
        eventDay: dEvenToIso(r.dEven),
        numerator: r.pClosing,
        denominator: r.pClosingNotAdjusted,
      })),
    ...capital
      .parse(JSON.parse(shares))
      .instrumentShareChange.map((r) => ({
        source: "shareChange" as const,
        eventDay: dEvenToIso(r.dEven),
        numerator: r.numberOfShareOld,
        denominator: r.numberOfShareNew,
      })),
  ].filter((f) => f.numerator > 0 && f.denominator > 0);
}

// A date alone is insufficient. Verify the event against the previous close and the reopening reference.
export function reconcile(bars: MarketBar[], events: Factor[]) {
  return bars.map((b, i): MarketBar => {
    const prev = bars[i - 1];
    if (!prev || !b.final || b.yesterday === prev.price) return b;
    const matches = events.filter(
      (f) =>
        f.eventDay >= prev.date &&
        f.eventDay <= b.date &&
        (f.source === "priceAdjust"
          ? Math.round(f.denominator) === prev.price && Math.round(f.numerator) === b.yesterday
          : Math.abs((prev.price * f.numerator) / f.denominator - b.yesterday) <= 1),
    );
    if (!b.yesterday || matches.length !== 1) return { ...b, quality: "gap", factor: null };
    return { ...b, quality: "valid", factor: matches[0] };
  });
}

// Ex-date prices are already on the new scale. Only rebase earlier sessions.
export function adjustedBars(bars: MarketBar[], roundToRial = true) {
  let scale = 1;
  return bars
    .toReversed()
    .map((b) => {
      if (!b.final || b.quality !== "valid") throw new Error("Unverified adjustment");
      const price = (n: number) => roundToRial ? Math.round(n * scale) : n * scale;
      const adjusted = {
        ...b,
        open: price(b.open),
        low: price(b.low),
        high: price(b.high),
        last: price(b.last),
        price: price(b.price),
        yesterday: price(b.yesterday),
      };
      if (b.factor) scale *= b.factor.numerator / b.factor.denominator;
      return adjusted;
    })
    .toReversed();
}
