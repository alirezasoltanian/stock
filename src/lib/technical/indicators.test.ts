import { expect, it } from "vitest";
import { indicator, type Indicator } from "./contracts";
import { example, folad } from "./folad";
import { replay } from "./replay";
import { calculate, IndicatorSeries, WilderRSI } from "./indicators";
import { technicalQuery, analyzeBars } from "./analysis";
import { adjustedSessions } from "./watch-service";

const bars = folad.bars;
const specs: Indicator[] = [
  { version: 1, name: "SMA", period: 10 },
  { version: 1, name: "EMA", period: 10 },
  { version: 1, name: "RSI", period: 14 },
  { version: 1, name: "ATR", period: 14 },
  { version: 1, name: "MACD", period: 12, fast: 5, signal: 4 },
  { version: 1, name: "Bollinger", period: 10, deviations: 2 },
  { version: 1, name: "Stochastic", period: 14, signal: 3 },
  { version: 1, name: "volumeSMA", period: 20 },
];

it("matches independent Wilder arithmetic to 1e-8, resets, and handles zero loss", () => {
  const changes = bars.slice(1).map((b, i) => b.close - bars[i].close);
  const results = calculate(bars, specs[2]);
  expect(results[13]).toMatchObject({ values: null, reason: "warming" });
  for (let i = 14; i < bars.length; i++) {
    const mean = (sign: number) => {
      const series = changes.slice(0, i).map((d) => Math.max(0, d * sign));
      let avg = series.slice(0, 14).reduce((a, b) => a + b) / 14;
      for (const x of series.slice(14)) avg = (avg * 13 + x) / 14;
      return avg;
    };
    expect(Math.abs(results[i].values!.value - (100 * mean(1)) / (mean(1) + mean(-1)))).toBeLessThan(1e-8);
  }
  const rsi = new WilderRSI(14);
  for (const direction of [0, 1, -1]) {
    rsi.reset();
    for (let i = 0; i < 14; i++) expect(rsi.add(100 + i * direction)).toBeNull();
    expect(rsi.add(100 + 14 * direction)).toBe(direction < 0 ? 0 : 100);
  }
});

it.each(specs)("restores checkpoints for $name after last and earlier revisions", (spec) => {
  const series = new IndicatorSeries(spec);
  const data = structuredClone(bars);
  for (const b of data) series.update(b);
  expect(series.history()).toEqual(calculate(data, spec));
  for (const i of [29, 6]) {
    const prefix = series.history().slice(0, i);
    data[i] = { ...data[i], close: data[i].close + 80, high: data[i].high + 120, volume: 0 };
    series.update(data[i]);
    expect(series.history().slice(0, i)).toEqual(prefix);
    expect(series.history()).toEqual(calculate(data, spec));
  }
  series.reset();
  expect(series.update(data[0]).reason).toBe("warming");
});

it("checks SMA manually, EMA and ATR seeds, MACD, volume, bands and flat oscillators", () => {
  expect(calculate(bars, specs[0]).at(-1)?.values?.value).toBe(bars.slice(-10).reduce((a, b) => a + b.close, 0) / 10);
  const data = bars.map((b, i) => ({ ...b, close: i + 1, high: i + 2, low: i, volume: 100 }));
  const values = specs.map((s) => calculate(data, s).at(-1)?.values);
  expect(values[1]?.value).toBeCloseTo(25.5);
  expect(values[3]?.value).toBe(2);
  expect(values[4]).toEqual({ macd: 3.5, signal: 3.5, histogram: 0 });
  expect(values[5]?.upper).toBeCloseTo(25.5 + 2 * Math.sqrt(8.25));
  expect(values[6]?.k).toBeCloseTo(1400 / 15);
  expect(values[7]?.value).toBe(100);
  expect(
    calculate(
      data.map((b) => ({ ...b, high: 10, low: 10, close: 10 })),
      specs[6],
    ).at(-1)?.reason,
  ).toBe("flat-range");
  expect(indicator.safeParse({ ...specs[4], fast: 15 }).success).toBe(false);
  expect(indicator.safeParse({ ...specs[0], period: 251 }).success).toBe(false);
});

const history = bars.map((b, i) => ({
  ...b,
  date: new Date(b.time).toISOString().slice(0, 10),
  price: b.close,
  yesterday: bars[i - 1]?.close ?? b.close,
  final: true,
  quality: "valid" as const,
  turnover: "0",
  trades: 1,
  factor: null,
}));
it("shares results with chart, excludes future factors and splits the raw price scale", () => {
  const query = technicalQuery.parse({
    symbol: "فولاد",
    basis: "adjusted-close",
    sessions: 1,
    indicators: [specs[0], specs[2]],
  });
  const adjusted = history.map((b, i) =>
    i === 25
      ? {
          ...b,
          yesterday: b.yesterday / 2,
          factor: { source: "shareChange" as const, numerator: 1, denominator: 2, eventDay: b.date },
        }
      : b,
  );
  const past = analyzeBars(adjusted, { ...query, through: history[24].date });
  const chart = replay(folad, example)[24];
  expect(past.indicators?.map((r) => r.readings[0].values?.value)).toEqual([chart.sma, chart.rsi]);
  const now = analyzeBars(adjusted, query);
  expect(now.indicators?.[1].readings[0].values?.value).toBeCloseTo(adjustedSessions(adjusted).at(-1)!.rsi!, 8);
  expect(now.indicators?.[1].sensitivity?.recentSessions).toBe(21);
  const raw = analyzeBars(adjusted, { ...query, basis: "raw-close" });
  expect(raw.samples).toBe(5);
  expect(raw.indicators?.[1].missing).toBe(10);
  expect(raw.indicators?.[1].readings[0]).toMatchObject({ values: null, reason: "warming" });
  expect(analyzeBars([...history, { ...history[29], quality: "gap" }], query).error).toBeTruthy();
});
