import { expect, it } from "vitest";
import { comparisonSeries } from "./comparison";

const first = {
  date: "2026-11-01",
  portfolioReturn: 0.1,
  indexReturn: 0.2,
  usdtReturn: null,
  hasIndex: true,
  hasUsdt: false,
};

it("rebases compounded returns and preserves missing quotes and calendar distances", () => {
  const common = { ...first, date: "2026-11-02", hasUsdt: true, usdtReturn: 0 };
  const [base, gap, end] = comparisonSeries([
    { ...first, hasIndex: false },
    common,
    { ...common, date: "2026-11-05", hasUsdt: false },
    { ...common, date: "2026-11-06", portfolioReturn: 0.21, indexReturn: 0.08, usdtReturn: 0.04 },
  ]);
  expect(base).toMatchObject({ date: common.date, portfolio: 0, index: 0, usdt: 0 });
  expect(gap.usdt).toBeNull();
  expect(gap.time - base.time).toBe(3 * (end.time - gap.time));
  expect(end.portfolio).toBeCloseTo(0.1);
  expect(end.index).toBeCloseTo(-0.1);
  expect(end.usdt).toBeCloseTo(0.04);
});

it("uses the full TEDPIX window even when FX starts late and stocks have a newer quote", () => {
  const series = comparisonSeries([
    first,
    { ...first, date: "2026-11-02", hasUsdt: true, usdtReturn: 0, portfolioReturn: 0.21, indexReturn: 0.26 },
    { ...first, date: "2026-11-03", hasIndex: false, portfolioReturn: 0.5 },
  ]);
  expect(series.map(day => day.date)).toEqual(["2026-11-01", "2026-11-02"]);
  expect(series[1].portfolio).toBeCloseTo(0.1);
  expect(series[1].index).toBeCloseTo(0.05);
  expect(series[1].usdt).toBeNull();
});

it("keeps available series when USDT is entirely absent", () => {
  expect(comparisonSeries([first])[0]).toMatchObject({ portfolio: 0, index: 0, usdt: null });
  expect(comparisonSeries([])).toEqual([]);
});
