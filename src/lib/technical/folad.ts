import fixture from "@/lib/market/fixtures/daily-folad.json";
import { scenario, series } from "./contracts";

export const folad = series.parse({
  version: 1,
  insCode: "46348559193224090",
  timeframe: "1D",
  basis: "close",
  adjustment: "raw",
  bars: fixture.closingPriceDaily.toReversed().map((row) => {
    const date = String(row.dEven);
    return {
      time: Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6)),
      open: row.priceFirst,
      high: row.priceMax,
      low: row.priceMin,
      close: row.pClosing,
      last: row.pDrCotVal,
      volume: row.qTotTran5J,
    };
  }),
});

// Level in force from the first session of this historical simulation.
export const example = scenario.parse({
  version: 1,
  insCode: folad.insCode,
  timeframe: "1D",
  adjustment: "raw",
  basis: "close",
  line: { kind: "horizontal", anchor: { time: folad.bars[0].time, price: 4500 }, id: "folad-demo", revision: 1 },
  trigger: "crossAbove",
  volumeSessions: 20,
  distance: { unit: "percent", value: 5 },
  invalidate: "atOrBelow",
  allowReentry: true,
});
