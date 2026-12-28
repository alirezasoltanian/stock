import { getText } from "./http";
import { normalizeFa } from "./tsetmc-parse";

export type CodalLetter = {
  tracingNo: string;
  symbol: string;
  companyName: string;
  title: string;
  publishDateTime: string;
  url: string;
  pdf?: string;
  excel?: string;
  attachments?: string;
};

type RawCodalResponse = {
  Letters?: {
    TracingNo?: number | string;
    Symbol?: string;
    CompanyName?: string;
    Title?: string;
    PublishDateTime?: string;
    Url?: string;
    PdfUrl?: string;
    ExcelUrl?: string;
    AttachmentUrl?: string;
  }[];
};

const CODAL_BASE = "https://codal.ir";
const CODAL_SEARCH_URL = "https://search.codal.ir/api/search/v2/q";

function fileLink(path: string | undefined, prefix: string) {
  if (!path) return;
  const url = URL.parse(path, CODAL_BASE);
  if (url?.href.startsWith(prefix)) return url.href;
}

export function reportButtons(letter: Pick<CodalLetter, "url" | "pdf" | "excel" | "attachments">) {
  return [
    { text: "📄 اصل گزارش", url: letter.url },
    ...(letter.pdf ? [{ text: "PDF", url: letter.pdf }] : []),
    ...(letter.excel ? [{ text: "اکسل", url: letter.excel }] : []),
    ...(letter.attachments ? [{ text: "پیوست‌ها", url: letter.attachments }] : []),
  ];
}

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
      pdf: fileLink(item.PdfUrl, CODAL_BASE + "/DownloadFile.aspx?"),
      attachments: fileLink(item.AttachmentUrl, CODAL_BASE + "/Reports/Attachment.aspx?"),
      excel: fileLink(item.ExcelUrl, "https://excel.codal.ir/service/Excel/"),
    });
  }
  return results;
}

/** Fetches recent Codal disclosures for one Persian stock symbol. */
export async function fetchCodalLetters(symbol: string, monthlyOnly = false): Promise<CodalLetter[]> {
  const params = new URLSearchParams({
    search: "true",
    PageNumber: "1",
    Symbol: symbol,
    Childs: "true",
    Mains: "true",
    Publisher: "false",
    IsNotAudited: "false",
    Length: "-1",
    Category: monthlyOnly ? "3" : "-1",
    CompanyState: "-1",
    CompanyType: "-1",
    Consolidatable: "true",
    NotConsolidatable: "true",
  });
  const text = await getText(`${CODAL_SEARCH_URL}?${params.toString()}`, { timeoutMs: 12_000 });
  return parseCodalLetters(text);
}
