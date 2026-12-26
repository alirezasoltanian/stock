import type { InstrumentKind, Market } from "@/lib/market/tsetmc-parse";

export type SignalInstrumentMeta = {
  market?: Market | null;
  kind?: InstrumentKind | null;
  name?: string | null;
  symbol?: string | null;
  boardCode?: string | null;
};

export type TehranClock = {
  /** ISO calendar date in Asia/Tehran, e.g. "2026-12-26". */
  date: string;
  /** 0 = Sun, 1 = Mon, ..., 6 = Sat. */
  weekday: number;
  /** Minutes elapsed since 00:00 Tehran time (0..1439). */
  minuteOfDay: number;
  /** True on Thursday (4) and Friday (5) when TSE/IFB/IME/IRENEX are closed. */
  isWeekend: boolean;
};

export type MarketSessionHours = {
  openMinute: number;
  closeMinute: number;
  trades24x7: boolean;
};

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const tehranPartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Tehran",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Breaks a timestamp into Tehran calendar date, weekday, and minute of day. */
export function tehranClock(at: Date = new Date()): TehranClock {
  const parts = tehranPartsFormatter.formatToParts(at);
  let year = "1970";
  let month = "01";
  let day = "01";
  let hour = 0;
  let minute = 0;
  let weekday = 0;

  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "weekday") weekday = WEEKDAY_INDEX[part.value] ?? 0;
  }

  return {
    date: `${year}-${month}-${day}`,
    weekday,
    minuteOfDay: hour * 60 + minute,
    isWeekend: weekday === 4 || weekday === 5,
  };
}

/**
 * Trading hours in Asia/Tehran for Iranian capital markets (TSE/IFB/IME/IRENEX) and 24/7 crypto.
 * - Regular equities, rights, equity/mixed ETFs, options, bonds: 09:00–12:30
 * - Fixed-income ETFs: 09:00–15:00
 * - Commodity / gold ETFs (IME / IRENEX / etf_commodity): 11:30–18:00
 */
export function marketSessionHours(inst?: SignalInstrumentMeta | null): MarketSessionHours {
  if (inst?.market === "crypto" || inst?.kind === "crypto") {
    return { openMinute: 0, closeMinute: 24 * 60, trades24x7: true };
  }
  if (inst?.kind === "etf_commodity" || inst?.market === "ime" || inst?.market === "irenex") {
    return { openMinute: 11 * 60 + 30, closeMinute: 18 * 60, trades24x7: false };
  }
  if (inst?.kind === "etf_fixed_income") {
    return { openMinute: 9 * 60, closeMinute: 15 * 60, trades24x7: false };
  }
  return { openMinute: 9 * 60, closeMinute: 12 * 60 + 30, trades24x7: false };
}

const LEVERAGED_ETF_RE = /اهرم|اهرمی|شتاب|موج|توان|بیدار|نارنج|جهش|پیشران|دوایکس|بهمن/;
const BASE_MARKET_BOARD_RE = /^(?:3|C|Z3|Z4|Z5)/i;

/**
 * Upper-bound normal daily price limit (دامنه نوسان) as a decimal fraction (e.g. 0.05 = ±5%),
 * or null for instruments without a fixed daily band (options, crypto).
 */
export function dailyPriceBandPercent(inst?: SignalInstrumentMeta | null): number | null {
  if (!inst) return 0.05;
  if (inst.market === "crypto" || inst.kind === "crypto" || inst.kind === "option") {
    return null;
  }
  if (inst.kind === "right" || inst.kind === "etf_commodity") {
    return 0.1;
  }
  if (inst.kind === "etf_equity" || inst.kind === "etf_mixed") {
    const label = `${inst.symbol ?? ""} ${inst.name ?? ""}`;
    if (LEVERAGED_ETF_RE.test(label)) return 0.1;
    return 0.05;
  }
  if (inst.kind === "etf_fixed_income" || inst.kind === "bond") {
    return 0.05;
  }
  if (inst.kind === "stock") {
    if (
      (inst.boardCode && BASE_MARKET_BOARD_RE.test(inst.boardCode.trim())) ||
      (inst.name && inst.name.includes("بازار پایه"))
    ) {
      return 0.03;
    }
    return 0.05;
  }
  return 0.05;
}

const CRYPTO_MIN_EVAL_MS = 60 * 60 * 1000;

/**
 * Returns true only when a daily quote (`quoteDate`, Tehran ISO YYYY-MM-DD) reflects
 * real market trading AFTER `publishedAt`:
 * - Rejects quotes from days before `publishedAt`.
 * - For same-day quotes on Iranian markets, rejects if `publishedAt` was at/after market close
 *   (or on Thu/Fri weekend), and waits until the session closes (`now >= close`) so a freshly posted
 *   intraday signal is not immediately marked as a -1.25% loss before the session finishes.
 */
export function isQuoteAfterSignal(
  quoteDate: string,
  publishedAt: Date,
  inst?: SignalInstrumentMeta | null,
  now: Date = new Date(),
): boolean {
  const pub = tehranClock(publishedAt);
  const session = marketSessionHours(inst);

  if (session.trades24x7) {
    if (quoteDate > pub.date) return true;
    if (quoteDate < pub.date) return false;
    return now.getTime() - publishedAt.getTime() >= CRYPTO_MIN_EVAL_MS;
  }

  if (quoteDate < pub.date) return false;
  if (quoteDate > pub.date) return true;

  // Same calendar day in Tehran: valid only if published before session close on a trading day
  // AND the session has now closed (or we are already past that day).
  if (pub.isWeekend || pub.minuteOfDay >= session.closeMinute) return false;
  const cur = tehranClock(now);
  return cur.date > pub.date || cur.minuteOfDay >= session.closeMinute;
}

function parseIsoUtcNoon(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

/** Counts Iranian market trading days (Sat–Wed) from `startDate` to `endDate` (ISO YYYY-MM-DD). */
export function countTradingSessions(startDate: string, endDate: string, includeStartDay: boolean): number {
  if (endDate < startDate) return 0;
  const cursor = parseIsoUtcNoon(startDate);
  const end = parseIsoUtcNoon(endDate);
  if (!includeStartDay) cursor.setUTCDate(cursor.getUTCDate() + 1);

  let count = 0;
  while (cursor.getTime() <= end.getTime()) {
    const day = cursor.getUTCDay(); // 0=Sun..6=Sat; Thu=4, Fri=5 are weekend
    if (day !== 4 && day !== 5) count++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

/**
 * Checks whether an observed gross move (|ref - entry| / entry) is plausible within `sessionsElapsed`
 * Iranian trading sessions under daily price band `band`.
 * Allows uncapped re-opening days (مجمع/شفاف‌سازی) when `actualDayMoveAbs` itself exceeded `band`.
 */
export function isReturnPlausibleForBand(
  grossMoveAbs: number,
  band: number | null,
  sessionsElapsed: number,
  actualDayMoveAbs?: number | null,
): boolean {
  if (band === null) return true;
  if (sessionsElapsed <= 0) return false;

  // Max intraday swing on day 1 is from -band to +band: (1+b)/(1-b) - 1 (e.g. ~10.5% for ±5%, ~22.2% for ±10%).
  // Over N sessions, compound up to (1+b)^N / (1-b) - 1, plus a small rounding margin.
  const compoundBound = Math.pow(1 + band, sessionsElapsed) / (1 - band) - 1 + 0.005;

  if (actualDayMoveAbs != null && actualDayMoveAbs > band + 0.015) {
    // Instrument had an uncapped re-opening session (بدون دامنه نوسان).
    return grossMoveAbs <= Math.max(compoundBound, actualDayMoveAbs + band + 0.02);
  }

  return grossMoveAbs <= compoundBound;
}

/** Shifts an ISO YYYY-MM-DD date by `deltaDays` (may be negative). */
export function shiftIsoDate(iso: string, deltaDays: number): string {
  const dt = parseIsoUtcNoon(iso);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}
