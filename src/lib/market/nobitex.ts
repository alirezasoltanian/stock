/**
 * Nobitex public market data parser and catalog for Iranian rial crypto markets (*-rls).
 * Quotes come from `/market/stats?dstCurrency=rls` (in rials) and daily OHLCV history from
 * `/market/udf/history?symbol=<BASE>IRT&resolution=D` (in tomans, multiplied by 10 to rials).
 */
import { z } from "zod";

import { tehranDate } from "@/lib/dates";
import { cryptoBaseSymbol, cryptoInsCode } from "@/lib/quantity";

import { normalizeFa, type DailyPrice, type InstrumentInfo, type SearchResult } from "./tsetmc-parse";

type CoinCatalogEntry = {
  /** Persian display name shown alongside the ticker. */
  fa: string;
  /** English display name. */
  en: string;
  /** Extra search aliases (Persian/English spellings without spaces/ZWNJ). */
  aliases?: string[];
};

export const CRYPTO_CATALOG: Record<string, CoinCatalogEntry> = {
  BTC: { fa: "بیت‌کوین", en: "Bitcoin", aliases: ["بیتکوین", "بیت کوین", "بیت"] },
  ETH: { fa: "اتریوم", en: "Ethereum", aliases: ["اتر"] },
  USDT: { fa: "تتر", en: "Tether", aliases: ["دلار تتر", "یواس‌دی‌تی"] },
  SOL: { fa: "سولانا", en: "Solana" },
  TON: { fa: "تون‌کوین", en: "Toncoin", aliases: ["تون کوین", "تونکوین"] },
  BNB: { fa: "بایننس‌کوین", en: "BNB", aliases: ["بایننس کوین", "بی‌ان‌بی"] },
  XRP: { fa: "ریپل", en: "Ripple" },
  TRX: { fa: "ترون", en: "TRON" },
  DOGE: { fa: "دوج‌کوین", en: "Dogecoin", aliases: ["دوج کوین", "دوجکوین", "دوج"] },
  ADA: { fa: "کاردانو", en: "Cardano" },
  LTC: { fa: "لایت‌کوین", en: "Litecoin", aliases: ["لایت کوین", "لایتکوین"] },
  BCH: { fa: "بیت‌کوین کش", en: "Bitcoin Cash", aliases: ["بیتکوین کش"] },
  LINK: { fa: "چین‌لینک", en: "Chainlink", aliases: ["چین لینک", "لینک"] },
  DOT: { fa: "پولکادات", en: "Polkadot", aliases: ["دات"] },
  AVAX: { fa: "آوالانچ", en: "Avalanche", aliases: ["آواکس"] },
  UNI: { fa: "یونی‌سواپ", en: "Uniswap", aliases: ["یونی سواپ"] },
  XLM: { fa: "استلار", en: "Stellar" },
  ETC: { fa: "اتریوم کلاسیک", en: "Ethereum Classic" },
  XMR: { fa: "مونرو", en: "Monero" },
  AAVE: { fa: "آوه", en: "Aave" },
  ATOM: { fa: "کازماس", en: "Cosmos", aliases: ["اتم"] },
  POL: { fa: "پالیگان", en: "Polygon", aliases: ["متیک", "MATIC"] },
  ARB: { fa: "آربیتروم", en: "Arbitrum" },
  OP: { fa: "آپتیمیزم", en: "Optimism" },
  SUI: { fa: "سویی", en: "Sui" },
  NEAR: { fa: "نیر پروتکل", en: "NEAR" },
  APT: { fa: "آپتوس", en: "Aptos" },
  FIL: { fa: "فایل‌کوین", en: "Filecoin", aliases: ["فایل کوین"] },
  NOT: { fa: "نات‌کوین", en: "Notcoin", aliases: ["نات کوین", "ناتکوین"] },
  DOGS: { fa: "داگز", en: "DOGS" },
  PAXG: { fa: "پکس‌گلد (طلای دیجیتال)", en: "PAX Gold", aliases: ["پکس گلد", "طلای دیجیتال"] },
  XAUT: { fa: "تتر گلد", en: "Tether Gold", aliases: ["تترگلد"] },
  DAI: { fa: "دای", en: "Dai" },
  USDC: { fa: "یواس‌دی کوین", en: "USD Coin" },
  "1K_SHIB": { fa: "شیبا (۱۰۰۰ واحد)", en: "1000 Shiba Inu", aliases: ["شیبا", "SHIB", "SHIBA"] },
  "1M_PEPE": { fa: "پپه (۱ میلیون واحد)", en: "1M Pepe", aliases: ["پپه", "PEPE"] },
  DASH: { fa: "دش", en: "Dash" },
  ZEC: { fa: "زی‌کش", en: "Zcash", aliases: ["زی کش"] },
  ALGO: { fa: "الگوراند", en: "Algorand" },
  SAND: { fa: "سندباکس", en: "The Sandbox" },
  MANA: { fa: "دیسنترالند", en: "Decentraland", aliases: ["مانا"] },
  INJ: { fa: "اینجکتیو", en: "Injective" },
  LDO: { fa: "لایدو", en: "Lido DAO" },
  GRT: { fa: "گراف", en: "The Graph" },
};

const POPULAR_ORDER = [
  "BTC",
  "ETH",
  "USDT",
  "SOL",
  "TON",
  "BNB",
  "XRP",
  "TRX",
  "DOGE",
  "ADA",
  "LTC",
  "PAXG",
  "XAUT",
  "LINK",
  "DOT",
  "AVAX",
  "BCH",
  "NOT",
  "DOGS",
  "1K_SHIB",
  "1M_PEPE",
];

function parseRialAmount(raw: string | number | undefined): bigint | null {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return BigInt(text);
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0) return null;
  return BigInt(Math.round(num));
}

const statItemSchema = z.object({
  isClosed: z.boolean().optional(),
  latest: z.union([z.string(), z.number()]).optional(),
  dayClose: z.union([z.string(), z.number()]).optional(),
  dayOpen: z.union([z.string(), z.number()]).optional(),
});

const statsResponseSchema = z.object({
  status: z.string(),
  stats: z.record(z.string(), statItemSchema),
});

export type NobitexMarketStat = {
  insCode: string;
  symbol: string;
  name: string;
  closed: boolean;
  latestRial: bigint;
  closeRial: bigint;
  openRial: bigint;
};

export function cryptoDisplayName(baseSymbol: string): string {
  const upper = baseSymbol.trim().toUpperCase();
  const meta = CRYPTO_CATALOG[upper];
  return meta ? `${meta.fa} (${meta.en})` : upper;
}

/** Parses `/market/stats?dstCurrency=rls` into normalized Rial crypto markets. */
export function parseNobitexStats(raw: string): NobitexMarketStat[] {
  const parsed = statsResponseSchema.parse(JSON.parse(raw));
  if (parsed.status !== "ok") throw new Error(`Nobitex stats returned status "${parsed.status}"`);

  const markets: NobitexMarketStat[] = [];
  for (const [pairKey, value] of Object.entries(parsed.stats)) {
    const match = /^([a-z0-9_]+)-rls$/i.exec(pairKey);
    if (!match) continue;
    const symbol = match[1].toUpperCase();
    const latestRial = parseRialAmount(value.latest);
    if (latestRial === null || latestRial <= 0n) continue;
    const closeRial = parseRialAmount(value.dayClose) ?? latestRial;
    const openRial = parseRialAmount(value.dayOpen) ?? closeRial;
    markets.push({
      insCode: cryptoInsCode(symbol),
      symbol,
      name: cryptoDisplayName(symbol),
      closed: Boolean(value.isClosed),
      latestRial,
      closeRial: closeRial > 0n ? closeRial : latestRial,
      openRial: openRial > 0n ? openRial : latestRial,
    });
  }
  return markets;
}

const foldQuery = (text: string) =>
  normalizeFa(text)
    .toLowerCase()
    .replace(/[\u200c\s\-_().]/g, "");

function coinSearchTerms(symbol: string): { exact: string[]; partial: string[] } {
  const upper = symbol.toUpperCase();
  const meta = CRYPTO_CATALOG[upper];
  const exact = [foldQuery(upper)];
  const partial = [foldQuery(upper)];
  if (meta) {
    exact.push(foldQuery(meta.fa), foldQuery(meta.en));
    partial.push(foldQuery(meta.fa), foldQuery(meta.en));
    for (const alias of meta.aliases ?? []) {
      exact.push(foldQuery(alias));
      partial.push(foldQuery(alias));
    }
  }
  return { exact, partial };
}

/** Searches Nobitex Rial markets by ticker, Persian name, or English name. */
export function searchNobitexMarkets(markets: NobitexMarketStat[], query: string): SearchResult[] {
  const q = foldQuery(query);
  if (q.length < 2) return [];

  const scored: { score: number; market: NobitexMarketStat }[] = [];
  for (const item of markets) {
    const { exact, partial } = coinSearchTerms(item.symbol);
    let score = 0;
    if (exact.includes(q)) score = 100;
    else if (partial.some((term) => term.startsWith(q))) score = 70;
    else if (partial.some((term) => term.includes(q))) score = 40;
    if (score === 0) continue;

    const popIdx = POPULAR_ORDER.indexOf(item.symbol);
    if (popIdx !== -1) score += Math.max(0, 25 - popIdx);
    if (item.closed) score -= 30;
    scored.push({ score, market: item });
  }

  scored.sort((a, b) => b.score - a.score || a.market.symbol.localeCompare(b.market.symbol));
  return scored.slice(0, 15).map(({ market }) => ({
    insCode: market.insCode,
    symbol: market.symbol,
    name: market.name,
    market: "crypto",
    active: !market.closed,
  }));
}

/** Exact match helper for symbol resolution (avoids fuzzy false-positives against Persian stock tickers). */
export function findExactCryptoMarket(markets: NobitexMarketStat[], query: string): NobitexMarketStat | null {
  const q = foldQuery(query);
  if (!q) return null;
  // Direct crypto:BTC form
  if (query.trim().toLowerCase().startsWith("crypto:")) {
    const base = cryptoBaseSymbol(query.trim()).toUpperCase();
    return markets.find((m) => m.symbol === base) ?? null;
  }
  for (const item of markets) {
    const { exact } = coinSearchTerms(item.symbol);
    if (exact.includes(q)) return item;
  }
  return null;
}

/** Builds an InstrumentInfo record for a Nobitex crypto insCode (e.g. "crypto:BTC"). */
export function nobitexInstrumentInfo(insCode: string): InstrumentInfo {
  const symbol = cryptoBaseSymbol(insCode).toUpperCase();
  return {
    insCode: cryptoInsCode(symbol),
    symbol,
    name: cryptoDisplayName(symbol),
    isin: null,
    market: "crypto",
    kind: "crypto",
    boardCode: "IRT",
    sectorName: "رمزارز",
    strikeRial: null,
    expiresOn: null,
    contractSize: null,
  };
}

/** Converts a Nobitex market stat to a DailyPrice quote (in rials) for today's Tehran date. */
export function statToDailyPrice(stat: NobitexMarketStat, now = new Date()): DailyPrice {
  return {
    tradeDate: tehranDate(now),
    closeRial: stat.closeRial,
    lastRial: stat.latestRial,
    yesterdayRial: stat.openRial,
  };
}

const udfHistorySchema = z.object({
  s: z.string(),
  t: z.array(z.number()).optional(),
  o: z.array(z.number()).optional(),
  c: z.array(z.number()).optional(),
});

/**
 * Parses `/market/udf/history?symbol=<BASE>IRT&resolution=D` into DailyPrice[] (newest first).
 * Nobitex UDF `*IRT` endpoints return prices in TOMANS, so each close/open is multiplied by 10 to rials.
 */
export function parseNobitexUdfHistory(raw: string): DailyPrice[] {
  const parsed = udfHistorySchema.parse(JSON.parse(raw));
  if (parsed.s !== "ok" || !parsed.t || !parsed.c) return [];

  const opens = parsed.o ?? parsed.c;
  const byDate = new Map<string, DailyPrice>();
  for (let i = 0; i < parsed.t.length; i++) {
    const ts = parsed.t[i];
    const closeToman = parsed.c[i];
    const openToman = opens[i] ?? closeToman;
    if (!Number.isFinite(ts) || !Number.isFinite(closeToman) || closeToman <= 0) continue;
    const tradeDate = tehranDate(new Date(ts * 1000));
    const closeRial = BigInt(Math.round(closeToman * 10));
    const yesterdayRial = BigInt(Math.round((Number.isFinite(openToman) && openToman > 0 ? openToman : closeToman) * 10));
    byDate.set(tradeDate, {
      tradeDate,
      closeRial,
      lastRial: closeRial,
      yesterdayRial,
    });
  }
  return [...byDate.values()].toSorted((a, b) => b.tradeDate.localeCompare(a.tradeDate));
}

/** Converts a crypto insCode (e.g. "crypto:BTC") to Nobitex's UDF symbol (e.g. "BTCIRT"). */
export function nobitexUdfSymbol(insCode: string): string {
  return `${cryptoBaseSymbol(insCode).toUpperCase()}IRT`;
}
