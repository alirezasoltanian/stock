import type { MarketSources } from "@/lib/market/sources";
import { normalizeFa } from "@/lib/market/tsetmc-parse";

export type Resolution =
  | { status: "resolved"; insCode: string; name: string }
  | { status: "ambiguous"; insCode: string; name: string; candidates: { insCode: string; name: string }[] }
  | { status: "unresolved" };

const loose = (text: string) => normalizeFa(text).replace(/[\s‌\-.]/g, "");

/** Letters that differ only by dots or a small mark, which screenshots and typing confuse. */
const LOOK_ALIKES: Record<string, string> = { ژ: "ز", ر: "ز", گ: "ک", پ: "ب", چ: "ج", ئ: "ی", ة: "ه", آ: "ا", أ: "ا", إ: "ا" };
const folded = (text: string) => loose(text).replace(/[ژرگپچئةآأإ]/g, (letter) => LOOK_ALIKES[letter]);

/** Other spellings of `symbol` using look-alike letters (ز/ژ/ر, ک/گ, …), at most 12, original excluded. */
function lookAlikeSpellings(symbol: string) {
  const swaps: Record<string, string[]> = { ز: ["ر", "ژ"], ر: ["ز"], ژ: ["ز"], ک: ["گ"], گ: ["ک"], ب: ["پ"], پ: ["ب"], ج: ["چ"], چ: ["ج"], ی: ["ئ"], ا: ["آ"] };
  let spellings = [""];
  for (const letter of symbol) {
    spellings = spellings.flatMap((prefix) => [letter, ...(swaps[letter] ?? [])].map((choice) => prefix + choice));
    if (spellings.length > 64) spellings = spellings.slice(0, 64);
  }
  return spellings.filter((spelling) => spelling !== symbol).slice(0, 12);
}

/**
 * Finds the TSETMC instrument for a broker's symbol. An exact symbol match wins;
 * when several share the symbol, the company name breaks the tie.
 */
export async function resolveSymbol(sources: MarketSources, symbol: string, description = ""): Promise<Resolution> {
  let results;
  try {
    results = await sources.tsetmc.search(symbol);
    for (const spelling of results.length === 0 ? lookAlikeSpellings(normalizeFa(symbol)) : []) {
      results = await sources.tsetmc.search(spelling);
      if (results.length > 0) break;
    }
  } catch {
    return { status: "unresolved" };
  }
  // Old and delisted instruments keep their symbol in search; a traded one wins.
  const sameSymbol = results.filter((result) => result.symbol === normalizeFa(symbol));
  const activeOnly = sameSymbol.filter((result) => result.active !== false);
  const exact = activeOnly.length > 0 ? activeOnly : sameSymbol;
  if (exact.length === 0) {
    // Screenshots and typing confuse letters that differ only by dots (ز/ژ, ک/گ…): suggest, never assume.
    const similar = results.filter((result) => folded(result.symbol) === folded(symbol));
    if (similar.length === 0) return { status: "unresolved" };
    return {
      status: "ambiguous",
      insCode: similar[0].insCode,
      name: similar[0].name,
      candidates: similar.map((result) => ({ insCode: result.insCode, name: result.name })),
    };
  }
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
