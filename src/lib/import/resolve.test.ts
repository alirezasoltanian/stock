import { describe, expect, it } from "vitest";

import type { MarketSources } from "@/lib/market/sources";

import { resolveSymbol } from "./resolve";

const index: Record<string, { insCode: string; symbol: string; name: string; market: string; active?: boolean }[]> = {
  شراز: [
    { insCode: "10", symbol: "شراز", name: "پالایش نفت شیراز", market: "tse", active: true },
    { insCode: "11", symbol: "شراز", name: "پالایش نفت شیراز", market: "ifb", active: false },
  ],
  فزر: [{ insCode: "20", symbol: "فزر", name: "فنرسازی زر", market: "tse", active: true }],
  فسوژ: [{ insCode: "1", symbol: "فسوژ", name: "فولاد سوژ", market: "tse" }],
  وغدیر: [{ insCode: "2", symbol: "وغدیر", name: "س.غدیر", market: "tse" }],
};
const sources = { tsetmc: { search: async (q: string) => index[q] ?? [] } } as unknown as MarketSources;

describe("matching a broker symbol to TSETMC", () => {
  it("matches exactly", async () => {
    expect(await resolveSymbol(sources, "وغدیر")).toMatchObject({ status: "resolved", insCode: "2" });
  });

  it("suggests, but does not assume, a symbol that differs only by a look-alike letter", async () => {
    // A screenshot read ژ as ز.
    expect(await resolveSymbol(sources, "فسوز")).toMatchObject({
      status: "ambiguous",
      insCode: "1",
      candidates: [{ insCode: "1", name: "فولاد سوژ" }],
    });
  });

  it("prefers the instrument that is still traded over an old one with the same symbol", async () => {
    expect(await resolveSymbol(sources, "شراز")).toMatchObject({ status: "resolved", insCode: "10" });
  });

  it("finds a symbol whose dotted letters were read the wrong way round", async () => {
    // A screenshot read فزر as فرز.
    expect(await resolveSymbol(sources, "فرز")).toMatchObject({ status: "ambiguous", insCode: "20" });
  });

  it("gives up when nothing is close", async () => {
    expect(await resolveSymbol(sources, "هیچ")).toEqual({ status: "unresolved" });
  });
});
