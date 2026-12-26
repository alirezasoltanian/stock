/**
 * Parsers for the undocumented TSETMC JSON API (cdn.tsetmc.com/api).
 * Responses are taken as raw text: some endpoints send insCode as a JSON number
 * larger than 2^53, so ids are read only from fields TSETMC sends as strings.
 */
import { z } from "zod";

import { dEvenToIso, jalaliToIso } from "@/lib/dates";

export type Market = "tse" | "ifb" | "ime" | "irenex" | "crypto";
export type InstrumentKind =
  | "stock"
  | "right"
  | "etf_equity"
  | "etf_mixed"
  | "etf_fixed_income"
  | "etf_commodity"
  | "option"
  | "bond"
  | "crypto"
  | "other";

export function normalizeFa(text: string | null | undefined) {
  return (text ?? "")
    .replace(/ك/g, "ک")
    .replace(/[يى]/g, "ی")
    .replace(/[‏‎]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function marketFromFlow(flow: number, symbol: string): Market | null {
  if (flow === 1) return "tse";
  if (flow === 2 || flow === 4) return "ifb";
  if (flow === 6) return "irenex";
  if (flow === 7) return "ime";
  if (flow === 3) return symbol.startsWith("ه") ? "ifb" : "tse";
  return null;
}

const searchSchema = z.object({
  instrumentSearch: z.array(
    z.object({
      insCode: z.string(),
      lVal18AFC: z.string(),
      lVal30: z.string(),
      flow: z.number(),
      lastDate: z.number().optional(),
    }),
  ),
});

/** `active` is false for old or delisted instruments that still show up in search. */
export type SearchResult = { insCode: string; symbol: string; name: string; market: Market; active: boolean };

export function parseSearch(raw: string): SearchResult[] {
  const { instrumentSearch } = searchSchema.parse(JSON.parse(raw));
  return instrumentSearch.flatMap((item) => {
    const symbol = normalizeFa(item.lVal18AFC);
    const market = marketFromFlow(item.flow, symbol);
    return market ? [{ insCode: item.insCode, symbol, name: normalizeFa(item.lVal30), market, active: item.lastDate !== 0 }] : [];
  });
}

const infoSchema = z.object({
  instrumentInfo: z.object({
    insCode: z.string(),
    lVal18AFC: z.string(),
    lVal30: z.string(),
    cIsin: z.string().nullable(),
    flow: z.number(),
    yVal: z.string(),
    cgrValCot: z.string().nullable(),
    contractSize: z.number(),
    faraDesc: z.string().nullable(),
    sector: z.object({ cSecVal: z.string().nullable(), lSecVal: z.string().nullable() }).nullable(),
  }),
});

function fundKind(description: string, market: Market): InstrumentKind {
  if (market === "ime" || market === "irenex" || /طلا|کالا|سکه|انرژی/.test(description)) return "etf_commodity";
  if (/درآمد ثابت/.test(description)) return "etf_fixed_income";
  if (/مختلط/.test(description)) return "etf_mixed";
  return "etf_equity";
}

function kindFromYVal(yVal: string, contractSize: number, name: string, sectorCode?: string | null): InstrumentKind | "fund" {
  if (["300", "303", "309", "313"].includes(yVal)) return "stock";
  if (["400", "403", "404"].includes(yVal)) return "right";
  if (["305", "380", "308"].includes(yVal)) return "fund";
  if (["311", "312", "320", "321"].includes(yVal) || (contractSize > 0 && name.startsWith("اختیار"))) return "option";
  if (["301", "306", "706", "208"].includes(yVal)) return "bond";
  if (sectorCode === "68" || name.startsWith("صندوق")) return "fund";
  return "other";
}

export type InstrumentInfo = {
  insCode: string;
  symbol: string;
  name: string;
  isin: string | null;
  market: Market;
  kind: InstrumentKind;
  boardCode: string | null;
  sectorName: string | null;
  strikeRial: bigint | null;
  expiresOn: string | null;
  contractSize: number | null;
};

export function parseInstrumentInfo(raw: string): InstrumentInfo {
  const { instrumentInfo: info } = infoSchema.parse(JSON.parse(raw));
  const symbol = normalizeFa(info.lVal18AFC);
  const name = normalizeFa(info.lVal30);
  const market = marketFromFlow(info.flow, symbol);
  if (!market) throw new Error(`Unsupported TSETMC market flow ${info.flow} for ${symbol}`);

  const base = kindFromYVal(info.yVal, info.contractSize, name, info.sector?.cSecVal?.trim() || null);
  const kind = base === "fund" ? fundKind(normalizeFa(info.faraDesc), market) : base;

  // Option names look like "اختیارخ اهرم-46000-1405/10/30".
  const option = kind === "option" ? /-(\d+)-(\d{4}\/\d{2}\/\d{2})$/.exec(name) : null;

  return {
    insCode: info.insCode,
    symbol,
    name,
    isin: info.cIsin,
    market,
    kind,
    boardCode: info.cgrValCot?.trim() || null,
    sectorName: normalizeFa(info.sector?.lSecVal) || null,
    strikeRial: option ? BigInt(option[1]) : null,
    expiresOn: option ? jalaliToIso(option[2]) : null,
    contractSize: kind === "option" ? info.contractSize : null,
  };
}

const priceSchema = z.object({
  dEven: z.number(),
  pClosing: z.number(),
  pDrCotVal: z.number(),
  priceYesterday: z.number(),
});

export type DailyPrice = { tradeDate: string; closeRial: bigint; lastRial: bigint; yesterdayRial: bigint };

const toDailyPrice = (row: z.infer<typeof priceSchema>): DailyPrice => ({
  tradeDate: dEvenToIso(row.dEven),
  closeRial: BigInt(Math.round(row.pClosing)),
  lastRial: BigInt(Math.round(row.pDrCotVal)),
  yesterdayRial: BigInt(Math.round(row.priceYesterday)),
});

export function parseClosingPrice(raw: string): DailyPrice {
  return toDailyPrice(z.object({ closingPriceInfo: priceSchema }).parse(JSON.parse(raw)).closingPriceInfo);
}

export function parseDailyList(raw: string): DailyPrice[] {
  return z
    .object({ closingPriceDaily: z.array(priceSchema) })
    .parse(JSON.parse(raw))
    .closingPriceDaily.map(toDailyPrice);
}

export function parseIndexHistory(raw: string): { tradeDate: string; value: string }[] {
  return z
    .object({ indexB2: z.array(z.object({ dEven: z.number(), xNivInuClMresIbs: z.number() })) })
    .parse(JSON.parse(raw))
    .indexB2.map((row) => ({ tradeDate: dEvenToIso(row.dEven), value: String(row.xNivInuClMresIbs) }));
}
