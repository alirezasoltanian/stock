import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";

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

/**
 * Latest price for each instrument. Calls TSETMC or Nobitex at most once a minute per instrument;
 * when it fails, returns the last stored price marked stale.
 */
export async function refreshQuotes(db: Db, sources: MarketSources, insCodes: string[], now = new Date()) {
  const results: Quote[] = [];

  for (const insCode of insCodes) {
    const stored = await latestStored(db, insCode);
    if (stored && now.getTime() - stored.fetchedAt.getTime() < QUOTE_MAX_AGE_MS) {
      results.push(toQuote(stored, false));
      continue;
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
      results.push(toQuote(row, false));
    } catch (error) {
      console.warn(`[market] quote for ${insCode} failed:`, (error as Error).message);
      if (stored) results.push(toQuote(stored, true));
    }
  }
  return results;
}

/** Stores official daily closes on or after `fromIso`. Returns the number of days written. */
export async function backfillHistory(db: Db, sources: MarketSources, insCode: string, fromIso: string, now = new Date()) {
  const rawDays = isCryptoInsCode(insCode)
    ? sources.nobitex?.history
      ? await sources.nobitex.history(insCode, fromIso)
      : []
    : await sources.tsetmc.history(insCode);
  const days = rawDays.filter((day) => day.tradeDate >= fromIso);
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
  const days = (await sources.tsetmc.indexHistory()).slice(-keepDays);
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

/** Stored daily closes for a set of instruments from a date on. */
export async function storedHistory(db: Db, insCodes: string[], fromIso: string) {
  if (insCodes.length === 0) return [];
  return db
    .select()
    .from(priceDaily)
    .where(and(inArray(priceDaily.insCode, insCodes), gte(priceDaily.tradeDate, fromIso)))
    .orderBy(priceDaily.tradeDate);
}
