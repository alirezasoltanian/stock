import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  normalizeFa,
  parseClosingPrice,
  parseDailyList,
  parseIndexHistory,
  parseInstrumentInfo,
  parseSearch,
} from "./tsetmc-parse";

const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", `${name}.json`), "utf8");

describe("Persian text from TSETMC", () => {
  it("replaces Arabic kaf and yeh with the Persian letters and trims", () => {
    expect(normalizeFa(" فولاد مباركه اصفهان ")).toBe("فولاد مبارکه اصفهان");
    expect(normalizeFa("صندوق س.سهام آواي معيار")).toBe("صندوق س.سهام آوای معیار");
  });
});

describe("instrument search", () => {
  it("returns tradable instruments with insCode kept as text", () => {
    const results = parseSearch(fixture("search-folad"));
    expect(results[0]).toEqual({
      insCode: "46348559193224090",
      symbol: "فولاد",
      name: "فولاد مبارکه اصفهان",
      market: "tse",
      active: true,
    });
    expect(results.every((r) => typeof r.insCode === "string")).toBe(true);
  });

  it("includes Iran Energy Exchange (flow 6) instruments such as سینرژی", () => {
    const raw = JSON.stringify({
      instrumentSearch: [
        {
          insCode: "45089143942380501",
          lVal18AFC: "سينرژي",
          lVal30: "صندوق سرمايه گذاري مبتني بر كالاي فارابي",
          flow: 6,
          lastDate: 20261220,
        },
      ],
    });
    expect(parseSearch(raw)).toEqual([
      {
        insCode: "45089143942380501",
        symbol: "سینرژی",
        name: "صندوق سرمایه گذاری مبتنی بر کالای فارابی",
        market: "irenex",
        active: true,
      },
    ]);
  });
});

describe("instrument info", () => {
  it("classifies a TSE stock", () => {
    expect(parseInstrumentInfo(fixture("info-folad"))).toMatchObject({
      insCode: "46348559193224090",
      symbol: "فولاد",
      isin: "IRO1FOLD0009",
      market: "tse",
      kind: "stock",
      boardCode: "N1",
      sectorName: "فلزات اساسی",
    });
  });

  it("classifies fund types from the fund description", () => {
    expect(parseInstrumentInfo(fixture("info-etf")).kind).toBe("etf_fixed_income");
    expect(parseInstrumentInfo(fixture("info-ifb"))).toMatchObject({ kind: "etf_equity", market: "ifb" });
    expect(parseInstrumentInfo(fixture("info-gold-ime"))).toMatchObject({ kind: "etf_commodity", market: "ime" });
  });

  it("classifies Iran Energy Exchange (flow 6) commodity ETFs even with an unfamiliar yVal", () => {
    const raw = JSON.stringify({
      instrumentInfo: {
        insCode: "45089143942380501",
        lVal18AFC: "سينرژي",
        lVal30: "صندوق سرمايه گذاري مبتني بر كالاي فارابي",
        cIsin: "IRTEETFD0009",
        flow: 6,
        yVal: "804",
        cgrValCot: "EN",
        contractSize: 0,
        faraDesc: "",
        sector: { cSecVal: "68 ", lSecVal: "صندوق سرمايه گذاري قابل معامله" },
      },
    });
    expect(parseInstrumentInfo(raw)).toMatchObject({
      insCode: "45089143942380501",
      symbol: "سینرژی",
      name: "صندوق سرمایه گذاری مبتنی بر کالای فارابی",
      isin: "IRTEETFD0009",
      market: "irenex",
      kind: "etf_commodity",
      boardCode: "EN",
    });
  });

  it("classifies rights", () => {
    expect(parseInstrumentInfo(fixture("info-right")).kind).toBe("right");
  });

  it("reads strike, expiry and contract size of an option", () => {
    expect(parseInstrumentInfo(fixture("info-option"))).toMatchObject({
      kind: "option",
      market: "tse",
      strikeRial: 46000n,
      expiresOn: "2027-01-20",
      contractSize: 1000,
    });
  });
});

describe("prices", () => {
  it("reads the closing price snapshot", () => {
    expect(parseClosingPrice(fixture("closing-folad"))).toEqual({
      tradeDate: "2026-11-11",
      closeRial: 4950n,
      lastRial: 4950n,
      yesterdayRial: 4810n,
    });
  });

  it("reads the daily history, newest first as TSETMC sends it", () => {
    const days = parseDailyList(fixture("daily-folad"));
    expect(days).toHaveLength(30);
    expect(days[0]).toEqual({ tradeDate: "2026-11-11", closeRial: 4950n, lastRial: 4950n, yesterdayRial: 4810n });
  });

  it("reads index closing values", () => {
    const days = parseIndexHistory(fixture("index-tedpix"));
    expect(days.at(-1)).toEqual({ tradeDate: "2026-11-11", value: "8427303.9" });
  });
});
