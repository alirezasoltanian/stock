import { and, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";

import { fxDaily, indexDaily, instrument, priceDaily } from "@/db/schema";
import type { Db } from "@/db/types";
import { tehranDate } from "@/lib/dates";
import { isCryptoInsCode } from "@/lib/quantity";

import { nobitexInstrumentInfo } from "./nobitex";
import type { MarketSources } from "./sources";
import { TEDPIX_INS_CODE } from "./sources";

const QUOTE_MAX_AGE_MS = 60_000;
const INSTRUMENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type Quote = {
  insCode: string;
  tradeDate: string;
  closeRial: bigint;
  lastRial: bigint;
  yesterdayRial: bigint;
  /** False when yesterday's price from TSETMC disagrees with the close we stored (ADR 0003). */
  verified: boolean;
  /** True when TSETMC could not be reached and this is the last stored price. */
  stale: boolean;
  fetchedAt: Date;
};

/** Makes sure the instrument row exists and is reasonably fresh. */
export async function ensureInstrument(db: Db, sources: MarketSources, insCode: string, now = new Date()) {
  const [existing] = await db.select().from(instrument).where(eq(instrument.insCode, insCode));
  if (existing && now.getTime() - existing.updatedAt.getTime() < INSTRUMENT_MAX_AGE_MS) return existing;

  const info = isCryptoInsCode(insCode)
    ? sources.nobitex?.info
      ? await sources.nobitex.info(insCode)
      : nobitexInstrumentInfo(insCode)
    : await sources.tsetmc.info(insCode);
  const values = { ...info, updatedAt: now };
  const [row] = await db
    .insert(instrument)
    .values(values)
    .onConflictDoUpdate({ target: instrument.insCode, set: values })
    .returning();
  return row;
}

async function latestStored(db: Db, insCode: string, before?: string) {
  const [row] = await db
    .select()
    .from(priceDaily)
    .where(before ? and(eq(priceDaily.insCode, insCode), lt(priceDaily.tradeDate, before)) : eq(priceDaily.insCode, insCode))
    .orderBy(desc(priceDaily.tradeDate))
    .limit(1);
  return row;
}

const toQuote = (row: typeof priceDaily.$inferSelect, stale: boolean): Quote => ({
  insCode: row.insCode,
  tradeDate: row.tradeDate,
  closeRial: row.closeRial,
  lastRial: row.lastRial,
  yesterdayRial: row.yesterdayRial,
  verified: row.verified === 1,
  stale,
  fetchedAt: row.fetchedAt,
});

async function latestStoredBatch(db: Db, insCodes: string[], beforeIso?: string) {
  if (insCodes.length === 0) return new Map<string, typeof priceDaily.$inferSelect>();
  const rows = await db
    .selectDistinctOn([priceDaily.insCode])
    .from(priceDaily)
    .where(
      beforeIso
        ? and(inArray(priceDaily.insCode, insCodes), lt(priceDaily.tradeDate, beforeIso))
        : inArray(priceDaily.insCode, insCodes),
    )
    .orderBy(priceDaily.insCode, desc(priceDaily.tradeDate));
  return new Map(rows.map((row) => [row.insCode, row]));
}

/**
 * Latest price for each instrument. Calls TSETMC or Nobitex at most once a minute per instrument;
 * when it fails, returns the last stored price marked stale.
 */
export async function refreshQuotes(db: Db, sources: MarketSources, insCodes: string[], now = new Date()) {
  const uniqueCodes = [...new Set(insCodes)];
  const storedByCode = await latestStoredBatch(db, uniqueCodes);
  const settled = await Promise.all(
    uniqueCodes.map(async (insCode): Promise<Quote | null> => {
      const stored = storedByCode.get(insCode);
      if (stored && now.getTime() - stored.fetchedAt.getTime() < QUOTE_MAX_AGE_MS) {
        return toQuote(stored, false);
      }

      try {
        const crypto = isCryptoInsCode(insCode);
        const fresh = crypto
          ? sources.nobitex?.quote
            ? await sources.nobitex.quote(insCode)
            : (() => {
                throw new Error("Nobitex quote source not configured");
              })()
          : await sources.tsetmc.quote(insCode);
        const previous = await latestStored(db, insCode, fresh.tradeDate);
        // Crypto trades 24/7 with no TSETMC corporate actions/splits, so yesterday's rolling 24h open need not match a prior close.
        const verified = crypto || !previous || previous.closeRial === fresh.yesterdayRial ? 1 : 0;
        const values = { insCode, ...fresh, verified, fetchedAt: now };
        const [row] = await db
          .insert(priceDaily)
          .values(values)
          .onConflictDoUpdate({ target: [priceDaily.insCode, priceDaily.tradeDate], set: values })
          .returning();
        return toQuote(row, false);
      } catch (error) {
        console.warn(`[market] quote for ${insCode} failed:`, (error as Error).message);
        return stored ? toQuote(stored, true) : null;
      }
    }),
  );
  return settled.filter((quote): quote is Quote => quote !== null);
}

/** Stores official daily closes on or after `fromIso`. Returns the number of days written. */
export async function backfillHistory(db: Db, sources: MarketSources, insCode: string, fromIso: string, now = new Date(), includePrior = false) {
  const rawDays = isCryptoInsCode(insCode)
    ? sources.nobitex?.history
      ? await sources.nobitex.history(insCode, fromIso)
      : []
    : await sources.tsetmc.history(insCode);
  const days = rawDays.filter((day) => day.tradeDate >= fromIso && day.closeRial > 0n);
  if (includePrior && !days.some(day => day.tradeDate === fromIso)) {
    // History is newest first. Even a long halt can span the start of the period.
    const prior = rawDays.find(day => day.tradeDate < fromIso && day.closeRial > 0n);
    if (prior) days.push(prior);
  }
  if (days.length === 0) return 0;
  await db
    .insert(priceDaily)
    .values(days.map((day) => ({ insCode, ...day, verified: 1, fetchedAt: now })))
    .onConflictDoUpdate({
      target: [priceDaily.insCode, priceDaily.tradeDate],
      set: {
        closeRial: sql`excluded.close_rial`,
        lastRial: sql`excluded.last_rial`,
        yesterdayRial: sql`excluded.yesterday_rial`,
        verified: sql`excluded.verified`,
        fetchedAt: sql`excluded.fetched_at`,
      },
    });
  return days.length;
}

/** Stores recent TEDPIX closes. */
export async function syncIndex(db: Db, sources: MarketSources, keepDays = 400) {
  const days = (await sources.tsetmc.indexHistory()).toSorted((a, b) => a.tradeDate.localeCompare(b.tradeDate)).slice(-keepDays);
  if (days.length === 0) return 0;
  await db
    .insert(indexDaily)
    .values(days.map((day) => ({ indexCode: TEDPIX_INS_CODE, tradeDate: day.tradeDate, value: day.value })))
    .onConflictDoUpdate({
      target: [indexDaily.indexCode, indexDaily.tradeDate],
      set: { value: sql`excluded.value`, fetchedAt: sql`now()` },
    });
  return days.length;
}

/** Records today's USDT rate (Tehran date); later calls the same day overwrite it, so the last one stands. */
export async function syncUsdt(db: Db, sources: MarketSources, now = new Date()) {
  const rateRial = await sources.nobitex.usdtRial();
  const values = { pair: "USDT_IRR", rateDate: tehranDate(now), rateRial, source: "nobitex", fetchedAt: now };
  await db
    .insert(fxDaily)
    .values(values)
    .onConflictDoUpdate({ target: [fxDaily.pair, fxDaily.rateDate], set: values });
  return rateRial;
}

type UsdtBackfillResult = { matched: number; inserted: number };

async function runUsdtBackfill(db: Db, sources: MarketSources, fromIso: string, now: Date): Promise<UsdtBackfillResult> {
  if (!sources.nobitex.history) return { matched: 0, inserted: 0 };
  const today = tehranDate(now);
  const rawDays = await sources.nobitex.history("crypto:USDT", fromIso);
  const days = rawDays.filter((day) => day.tradeDate >= fromIso && day.tradeDate < today && day.closeRial > 0n);
  if (!days.some((day) => day.tradeDate === fromIso)) {
    // History is newest first; keep the last close before `fromIso` so the benchmark has a baseline on `fromIso`.
    const prior = rawDays.find((day) => day.tradeDate < fromIso && day.closeRial > 0n);
    if (prior) days.push(prior);
  }
  if (days.length === 0) return { matched: 0, inserted: 0 };
  const inserted = await db
    .insert(fxDaily)
    .values(
      days.map((day) => ({
        pair: "USDT_IRR",
        rateDate: day.tradeDate,
        rateRial: day.closeRial,
        source: "nobitex",
        fetchedAt: now,
      })),
    )
    .onConflictDoNothing({ target: [fxDaily.pair, fxDaily.rateDate] })
    .returning({ rateDate: fxDaily.rateDate });
  return { matched: days.length, inserted: inserted.length };
}

/** Backfills missing daily USDT/IRR closes before today from Nobitex UDF history without overwriting live rows. */
export async function backfillUsdtHistory(db: Db, sources: MarketSources, fromIso: string, now = new Date()) {
  return (await runUsdtBackfill(db, sources, fromIso, now)).inserted;
}

/** Stored daily closes for a set of instruments from a date on. */
export async function storedHistory(db: Db, insCodes: string[], fromIso: string) {
  if (insCodes.length === 0) return [];
  return db
    .select()
    .from(priceDaily)
    .where(and(inArray(priceDaily.insCode, insCodes), gte(priceDaily.tradeDate, fromIso)))
    .orderBy(priceDaily.tradeDate);
}

// A suspended instrument can legitimately have gaps. Share concurrent dashboard
// requests and avoid downloading the entire exchange history on every render.
type HistoryCheck = { until: number; work: Promise<number> };
type UsdtHistoryCheck = { until: number; work: Promise<UsdtBackfillResult> };
const historyChecks = new WeakMap<Db, Map<string, HistoryCheck>>();
const usdtHistoryChecks = new WeakMap<Db, Map<string, UsdtHistoryCheck>>();

/**
 * Ensures `fx_daily` has a baseline on or before `since` and covers TEDPIX sessions before today.
 * Shares concurrent dashboard requests and caches checks for an hour to avoid redundant UDF calls.
 */
export async function ensureUsdtHistory(db: Db, sources: MarketSources, since: string, now = new Date()) {
  if (!sources.nobitex.history) return 0;
  const today = tehranDate(now);
  if (since >= today) return 0;

  const [baseFx, stored, sessions] = await Promise.all([
    db
      .select({ rateDate: fxDaily.rateDate })
      .from(fxDaily)
      .where(and(eq(fxDaily.pair, "USDT_IRR"), lte(fxDaily.rateDate, since)))
      .orderBy(desc(fxDaily.rateDate))
      .limit(1),
    db
      .select({ rateDate: fxDaily.rateDate })
      .from(fxDaily)
      .where(and(eq(fxDaily.pair, "USDT_IRR"), gte(fxDaily.rateDate, since), lt(fxDaily.rateDate, today))),
    db
      .select({ date: indexDaily.tradeDate })
      .from(indexDaily)
      .where(and(eq(indexDaily.indexCode, TEDPIX_INS_CODE), gte(indexDaily.tradeDate, since), lt(indexDaily.tradeDate, today))),
  ]);

  const covered = new Set(stored.map((row) => row.rateDate));
  if (baseFx.length > 0 && sessions.every((day) => covered.has(day.date))) return 0;

  const checks = usdtHistoryChecks.get(db) ?? new Map<string, UsdtHistoryCheck>();
  usdtHistoryChecks.set(db, checks);
  for (const [key, check] of checks) if (check.until <= now.getTime()) checks.delete(key);

  let check = checks.get(since);
  if (!check) {
    check = { until: now.getTime() + 3_600_000, work: runUsdtBackfill(db, sources, since, now) };
    checks.set(since, check);
  }
  try {
    const { matched, inserted } = await check.work;
    if (matched === 0) checks.delete(since);
    return inserted;
  } catch (error) {
    checks.delete(since);
    throw error;
  }
}

export async function performanceHistory(db: Db, sources: MarketSources, codes: string[], since: string, now: Date) {
  if (!codes.length) return [];
  const today = tehranDate(now);
  const [stored, sessions] = await Promise.all([
    storedHistory(db, codes, since),
    db.select({ date: indexDaily.tradeDate }).from(indexDaily)
      .where(and(eq(indexDaily.indexCode, TEDPIX_INS_CODE), gte(indexDaily.tradeDate, since), lt(indexDaily.tradeDate, today))),
  ]);
  const checks = historyChecks.get(db) ?? new Map<string, HistoryCheck>();
  historyChecks.set(db, checks);
  for (const [key, check] of checks) if (check.until <= now.getTime()) checks.delete(key);
  const covered = new Map(codes.map(code => [code, new Set<string>()]));
  for (const row of stored) if (row.closeRial > 0n) covered.get(row.insCode)?.add(row.tradeDate);
  const missing = codes.filter(code => {
    const dates = covered.get(code)!;
    return !dates.has(since) || sessions.some(day => !dates.has(day.date));
  });
  if (!missing.length) return stored;

  await Promise.all(missing.map(async code => {
    const key = code + ":" + since;
    let check = checks.get(key);
    if (!check) {
      check = { until: now.getTime() + 3_600_000, work: backfillHistory(db, sources, code, since, now, true) };
      checks.set(key, check);
    }
    try {
      if ((await check.work) === 0) checks.delete(key);
    } catch {
      checks.delete(key);
      console.warn(`[market] history unavailable for ${code}`);
    }
  }));
  const rows = await storedHistory(db, codes, since);
  const needPrior = missing.filter(
    (code) => !rows.some((row) => row.insCode === code && row.tradeDate === since && row.closeRial > 0n),
  );
  if (needPrior.length > 0) {
    const priors = await latestStoredBatch(db, needPrior, since);
    for (const code of needPrior) {
      const prior = priors.get(code);
      if (prior) rows.push(prior);
    }
  }
  return rows;
}
