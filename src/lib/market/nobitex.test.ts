import { describe, expect, it } from "vitest";

import {
  nobitexInstrumentInfo,
  nobitexUdfSymbol,
  parseNobitexStats,
  parseNobitexUdfHistory,
  searchNobitexMarkets,
} from "./nobitex";

const SAMPLE_STATS = JSON.stringify({
  status: "ok",
  stats: {
    "btc-rls": {
      isClosed: false,
      latest: "143800000010",
      dayClose: "143800000010",
      dayOpen: "141372645960",
    },
    "eth-rls": {
      isClosed: false,
      latest: "4590000030",
      dayClose: "4590000030",
      dayOpen: "4486001020",
    },
    "usdt-rls": {
      isClosed: false,
      latest: "2911570",
      dayClose: "2911570",
      dayOpen: "2917000",
    },
    "not-rls": {
      isClosed: false,
      latest: "832.5",
      dayClose: "832.5",
      dayOpen: "820.1",
    },
    "btc-usdt": {
      isClosed: false,
      latest: "95000",
    },
  },
});

describe("nobitex crypto parser", () => {
  it("parses only *-rls markets and rounds fractional rial quotes", () => {
    const markets = parseNobitexStats(SAMPLE_STATS);
    expect(markets.map((m) => m.insCode)).toEqual(["crypto:BTC", "crypto:ETH", "crypto:USDT", "crypto:NOT"]);
    expect(markets[0].latestRial).toBe(143_800_000_010n);
    expect(markets[3].latestRial).toBe(833n);
  });

  it("finds coins by English ticker, English name, or Persian name/alias", () => {
    const markets = parseNobitexStats(SAMPLE_STATS);
    expect(searchNobitexMarkets(markets, "BTC")[0]).toMatchObject({ insCode: "crypto:BTC", market: "crypto" });
    expect(searchNobitexMarkets(markets, "بیتکوین")[0]).toMatchObject({ insCode: "crypto:BTC", symbol: "BTC" });
    expect(searchNobitexMarkets(markets, "اتریوم")[0]).toMatchObject({ insCode: "crypto:ETH", symbol: "ETH" });
    expect(searchNobitexMarkets(markets, "تتر")[0]).toMatchObject({ insCode: "crypto:USDT", symbol: "USDT" });
  });

  it("builds crypto instrument metadata and UDF symbols", () => {
    expect(nobitexInstrumentInfo("crypto:BTC")).toMatchObject({
      insCode: "crypto:BTC",
      symbol: "BTC",
      market: "crypto",
      kind: "crypto",
      sectorName: "رمزارز",
    });
    expect(nobitexUdfSymbol("crypto:ETH")).toBe("ETHIRT");
  });

  it("parses Nobitex UDF daily history from tomans to rials newest-first", () => {
    const raw = JSON.stringify({
      s: "ok",
      t: [1797366600, 1797453000],
      o: [13192991803.0, 12997150119.0],
      c: [12961878910.0, 13525099999.0],
    });
    const days = parseNobitexUdfHistory(raw);
    expect(days).toHaveLength(2);
    expect(days[0].tradeDate > days[1].tradeDate).toBe(true);
    expect(days[0].closeRial).toBe(135_250_999_990n);
    expect(days[0].yesterdayRial).toBe(129_971_501_190n);
    expect(days[1].closeRial).toBe(129_618_789_100n);
  });
});
