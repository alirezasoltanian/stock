import { z } from "zod";

import { getText } from "./http";
import {
  nobitexInstrumentInfo,
  nobitexUdfSymbol,
  parseNobitexStats,
  parseNobitexUdfHistory,
  searchNobitexMarkets,
  statToDailyPrice,
  type NobitexMarketStat,
} from "./nobitex";
import {
  parseClosingPrice,
  parseDailyList,
  parseIndexHistory,
  parseInstrumentInfo,
  parseSearch,
  type DailyPrice,
  type InstrumentInfo,
  type SearchResult,
} from "./tsetmc-parse";

const TSETMC = "https://cdn.tsetmc.com/api";
export const barSources = {
  history: (code:string)=>getText(`${TSETMC}/ClosingPrice/GetClosingPriceDailyList/${code}/0`,{timeoutMs:20000}),
  dividends:(code:string)=>getText(`${TSETMC}/ClosingPrice/GetPriceAdjustList/${code}`),
  capital:(code:string)=>getText(`${TSETMC}/Instrument/GetInstrumentShareChange/${code}`),
};
const NOBITEX = "https://apiv2.nobitex.ir";

/** The main TEDPIX index (شاخص کل). */
export const TEDPIX_INS_CODE = "32097828799138957";

export const tsetmc = {
  search: async (query: string) => parseSearch(await getText(`${TSETMC}/Instrument/GetInstrumentSearch/${encodeURIComponent(query)}`)),
  info: async (insCode: string) => parseInstrumentInfo(await getText(`${TSETMC}/Instrument/GetInstrumentInfo/${insCode}`)),
  quote: async (insCode: string) => parseClosingPrice(await getText(`${TSETMC}/ClosingPrice/GetClosingPriceInfo/${insCode}`)),
  /** Full daily history, newest first. */
  history: async (insCode: string) => parseDailyList(await getText(`${TSETMC}/ClosingPrice/GetClosingPriceDailyList/${insCode}/0`)),
  indexHistory: async (insCode = TEDPIX_INS_CODE) =>
    parseIndexHistory(await getText(`${TSETMC}/Index/GetIndexB2History/${insCode}`, { timeoutMs: 20_000 })),
};

const orderbookSchema = z.object({ status: z.literal("ok"), lastTradePrice: z.string().regex(/^\d+$/) });

/** Nobitex quotes USDTIRT in rial. */
export function parseNobitexLastPrice(raw: string) {
  return BigInt(orderbookSchema.parse(JSON.parse(raw)).lastTradePrice);
}

const STATS_CACHE_TTL_MS = 60_000;
let statsCache: { fetchedAt: number; markets: NobitexMarketStat[] } | null = null;

async function fetchNobitexRlsStats(): Promise<NobitexMarketStat[]> {
  const now = Date.now();
  if (statsCache && now - statsCache.fetchedAt < STATS_CACHE_TTL_MS) return statsCache.markets;
  const markets = parseNobitexStats(await getText(`${NOBITEX}/market/stats?dstCurrency=rls`, { timeoutMs: 10_000 }));
  statsCache = { fetchedAt: now, markets };
  return markets;
}

export const nobitex = {
  usdtRial: async () => parseNobitexLastPrice(await getText(`${NOBITEX}/v3/orderbook/USDTIRT`, { timeoutMs: 8_000 })),
  search: async (query: string): Promise<SearchResult[]> => searchNobitexMarkets(await fetchNobitexRlsStats(), query),
  info: async (insCode: string): Promise<InstrumentInfo> => {
    const markets = await fetchNobitexRlsStats();
    const exists = markets.some((m) => m.insCode === insCode);
    if (!exists) throw new Error(`Unsupported Nobitex market ${insCode}`);
    return nobitexInstrumentInfo(insCode);
  },
  quote: async (insCode: string): Promise<DailyPrice> => {
    const markets = await fetchNobitexRlsStats();
    const stat = markets.find((m) => m.insCode === insCode);
    if (!stat) throw new Error(`Nobitex quote not found for ${insCode}`);
    return statToDailyPrice(stat);
  },
  history: async (insCode: string, fromIso?: string): Promise<DailyPrice[]> => {
    const to = Math.floor(Date.now() / 1000);
    const from = fromIso ? Math.max(0, Math.floor(Date.parse(`${fromIso}T00:00:00Z`) / 1000) - 86_400) : to - 400 * 86_400;
    const symbol = nobitexUdfSymbol(insCode);
    // Nobitex UDF returns at most 500 candles per request; slice wider spans into 450-day windows.
    const windowSec = 450 * 86_400;
    const byDate = new Map<string, DailyPrice>();
    for (let cursor = from; cursor < to; cursor += windowSec) {
      const chunkTo = Math.min(to, cursor + windowSec);
      const chunk = parseNobitexUdfHistory(
        await getText(`${NOBITEX}/market/udf/history?symbol=${encodeURIComponent(symbol)}&resolution=D&from=${cursor}&to=${chunkTo}`, {
          timeoutMs: 12_000,
        }),
      );
      for (const day of chunk) byDate.set(day.tradeDate, day);
    }
    return [...byDate.values()].toSorted((a, b) => b.tradeDate.localeCompare(a.tradeDate));
  },
};

export type NobitexSource = {
  usdtRial: () => Promise<bigint>;
  search?: (query: string) => Promise<SearchResult[]>;
  info?: (insCode: string) => Promise<InstrumentInfo>;
  quote?: (insCode: string) => Promise<DailyPrice>;
  history?: (insCode: string, fromIso?: string) => Promise<DailyPrice[]>;
};

export type MarketSources = { tsetmc: typeof tsetmc; nobitex: NobitexSource };
export const liveSources: MarketSources = { tsetmc, nobitex };
