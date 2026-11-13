import { z } from "zod";

import { getText } from "./http";
import {
  parseClosingPrice,
  parseDailyList,
  parseIndexHistory,
  parseInstrumentInfo,
  parseSearch,
} from "./tsetmc-parse";

const TSETMC = "https://cdn.tsetmc.com/api";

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

export const nobitex = {
  usdtRial: async () => parseNobitexLastPrice(await getText("https://apiv2.nobitex.ir/v3/orderbook/USDTIRT", { timeoutMs: 8_000 })),
};

export type MarketSources = { tsetmc: typeof tsetmc; nobitex: typeof nobitex };
export const liveSources: MarketSources = { tsetmc, nobitex };
