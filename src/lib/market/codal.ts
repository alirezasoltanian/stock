import { getText } from "./http";
import { normalizeFa } from "./tsetmc-parse";

export type CodalLetter = {
  tracingNo: string;
  symbol: string;
  companyName: string;
  title: string;
  publishDateTime: string;
  url: string;
};

type RawCodalResponse = {
  Letters?: {
    TracingNo?: number | string;
    Symbol?: string;
    CompanyName?: string;
    Title?: string;
    PublishDateTime?: string;
    Url?: string;
  }[];
};

const CODAL_BASE = "https://codal.ir";
const CODAL_SEARCH_URL = "https://search.codal.ir/api/search/v2/q";

/** Parses JSON returned by search.codal.ir/api/search/v2/q. */
export function parseCodalLetters(rawJson: string): CodalLetter[] {
  const data = JSON.parse(rawJson) as RawCodalResponse;
  if (!Array.isArray(data?.Letters)) return [];
  const results: CodalLetter[] = [];
  for (const item of data.Letters) {
    if (item.TracingNo === undefined || item.TracingNo === null || !item.Title) continue;
    const rawUrl = (item.Url ?? "").trim();
    const url = rawUrl.startsWith("http://") || rawUrl.startsWith("https://")
      ? rawUrl
      : rawUrl
        ? `${CODAL_BASE}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`
        : `${CODAL_BASE}/Reports/Decision.aspx?LetterSerial=${encodeURIComponent(String(item.TracingNo))}`;
    results.push({
      tracingNo: String(item.TracingNo).trim(),
      symbol: normalizeFa(item.Symbol ?? ""),
      companyName: normalizeFa(item.CompanyName ?? ""),
      title: normalizeFa(item.Title),
      publishDateTime: (item.PublishDateTime ?? "").trim(),
      url,
    });
  }
  return results;
}

/** Fetches recent Codal disclosures for one Persian stock symbol. */
export async function fetchCodalLetters(symbol: string): Promise<CodalLetter[]> {
  const params = new URLSearchParams({
    search: "true",
    PageNumber: "1",
    Symbol: symbol,
    Childs: "true",
    Mains: "true",
    Publisher: "false",
    IsNotAudited: "false",
    Length: "-1",
    Category: "-1",
    CompanyState: "-1",
    CompanyType: "-1",
    Consolidatable: "true",
    NotConsolidatable: "true",
  });
  const text = await getText(`${CODAL_SEARCH_URL}?${params.toString()}`, { timeoutMs: 12_000 });
  return parseCodalLetters(text);
}
