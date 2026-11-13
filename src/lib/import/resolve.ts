import type { MarketSources } from "@/lib/market/sources";
import { normalizeFa } from "@/lib/market/tsetmc-parse";

export type Resolution =
  | { status: "resolved"; insCode: string; name: string }
  | { status: "ambiguous"; insCode: string; name: string; candidates: { insCode: string; name: string }[] }
  | { status: "unresolved" };

const loose = (text: string) => normalizeFa(text).replace(/[\s‌\-.]/g, "");

/**
 * Finds the TSETMC instrument for a broker's symbol. An exact symbol match wins;
 * when several share the symbol, the company name breaks the tie.
 */
export async function resolveSymbol(sources: MarketSources, symbol: string, description = ""): Promise<Resolution> {
  let results;
  try {
    results = await sources.tsetmc.search(symbol);
  } catch {
    return { status: "unresolved" };
  }
  const exact = results.filter((result) => result.symbol === normalizeFa(symbol));
  if (exact.length === 0) return { status: "unresolved" };
  if (exact.length === 1) return { status: "resolved", insCode: exact[0].insCode, name: exact[0].name };

  const byName = description ? exact.filter((result) => loose(result.name) === loose(description)) : [];
  if (byName.length === 1) return { status: "resolved", insCode: byName[0].insCode, name: byName[0].name };
  return {
    status: "ambiguous",
    insCode: exact[0].insCode,
    name: exact[0].name,
    candidates: exact.map((result) => ({ insCode: result.insCode, name: result.name })),
  };
}
