type Observation = {
  date: string;
  portfolioReturn: number;
  indexReturn: number | null;
  usdtReturn: number | null;
  hasIndex: boolean;
  hasUsdt: boolean;
};

function rebase(value: number | null, base: number | null) {
  if (value === null || base === null || base <= -1) return null;
  return (1 + value) / (1 + base) - 1;
}

export function comparisonSeries(series: Observation[]) {
  const includeIndex = series.some((day) => day.hasIndex);
  // The secondary FX series must never shorten the TEDPIX comparison.
  const start = series.findIndex((day) => (!includeIndex || day.hasIndex) && day.portfolioReturn > -1);
  if (start < 0) return [];
  const base = series[start];
  const end = includeIndex ? series.findLastIndex(day => day.hasIndex) : series.length - 1;
  return series.slice(start, end + 1).map((day) => ({
    date: day.date,
    time: Date.parse(day.date),
    portfolio: rebase(day.portfolioReturn, base.portfolioReturn),
    index: day.hasIndex ? rebase(day.indexReturn, base.indexReturn) : null,
    usdt: day.hasUsdt ? rebase(day.usdtReturn, base.usdtReturn) : null,
  }));
}
