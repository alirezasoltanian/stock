import { indicator, type Indicator } from "./contracts";

export type Sample = { time: number; close: number; high: number; low: number; volume: number };
type Values = Record<string, number>;
type Seed = { count: number; value: number };
type State = { average?: Seed; loss?: Seed; fast?: Seed; signal?: Seed; k?: number[] };
type Point = { time: number; values: Values | null; reason: "warming" | "flat-range" | null };

// Keep a partial sum until the first full period. Afterwards each update is recursive.
function smooth(old: Seed | undefined, x: number, n: number, alpha: number): Seed {
  const count = (old?.count ?? 0) + 1;
  const prior = old?.value ?? 0;
  if (count < n) return { count, value: prior + x };
  if (count === n) return { count, value: (prior + x) / n };
  return { count, value: prior + alpha * (x - prior) };
}
function momentum(state: State, change: number, n: number) {
  state.average = smooth(state.average, Math.max(0, change), n, 1 / n);
  state.loss = smooth(state.loss, Math.max(0, -change), n, 1 / n);
  if (state.loss.count < n) return null;
  return state.loss.value === 0 ? 100 : 100 - 100 / (1 + state.average.value / state.loss.value);
}

export class WilderRSI {
  private state: State = {};
  private last?: number;
  constructor(private readonly period: number) {}
  add(price: number) {
    const result = this.last === undefined ? null : momentum(this.state, price - this.last, this.period);
    this.last = price;
    return result;
  }
  reset() {
    this.state = {};
    this.last = undefined;
  }
}

export function describeIndicator(s: Indicator) {
  const input =
    s.name === "volumeSMA" ? "volume" : s.name === "ATR" || s.name === "Stochastic" ? "high,low,close" : "close";
  const smoothing = {
    RSI: "Wilder",
    ATR: "Wilder",
    SMA: "simple",
    EMA: "exponential",
    volumeSMA: "simple",
    MACD: "exponential",
    Bollinger: "simple, population standard deviation",
    Stochastic: "fast %K, simple %D",
  }[s.name];
  const minimum = s.period + (s.name === "RSI" ? 1 : s.name === "MACD" || s.name === "Stochastic" ? s.signal - 1 : 0);
  return { ...s, input, smoothing, minimum };
}

function advance(s: Indicator, state: State, rows: Sample[], i: number): Values | null {
  const n = s.period;
  const { high, low, close } = rows[i];
  const prior = rows[i - 1]?.close;
  if (s.name === "RSI") {
    if (!i) return null;
    const value = momentum(state, close - prior, n);
    return value === null ? null : { value };
  }
  if (s.name === "EMA" || s.name === "ATR" || s.name === "MACD") {
    const x =
      s.name === "ATR" ? Math.max(high - low, Math.abs(high - (prior ?? high)), Math.abs(low - (prior ?? low))) : close;
    state.average = smooth(state.average, x, n, s.name === "ATR" ? 1 / n : 2 / (n + 1));
    if (s.name !== "MACD") return i + 1 < n ? null : { value: state.average.value };
    state.fast = smooth(state.fast, x, s.fast, 2 / (s.fast + 1));
    if (i + 1 < n) return null;
    const macd = state.fast.value - state.average.value;
    state.signal = smooth(state.signal, macd, s.signal, 2 / (s.signal + 1));
    if (state.signal.count < s.signal) return null;
    return { macd, signal: state.signal.value, histogram: macd - state.signal.value };
  }
  if (i + 1 < n) return null;
  const window = rows.slice(i + 1 - n, i + 1);
  if (s.name === "Stochastic") {
    const min = Math.min(...window.map((b) => b.low)),
      max = Math.max(...window.map((b) => b.high));
    if (max === min) {
      state.k = [];
      return null;
    }
    const k = (100 * (close - min)) / (max - min);
    state.k = [...(state.k ?? []), k].slice(-s.signal);
    return state.k.length < s.signal ? null : { k, d: state.k.reduce((a, b) => a + b, 0) / s.signal };
  }
  const value = window.reduce((sum, b) => sum + (s.name === "volumeSMA" ? b.volume : b.close), 0) / n;
  if (s.name !== "Bollinger") return { value };
  const width = s.deviations * Math.sqrt(window.reduce((sum, b) => sum + (b.close - value) ** 2, 0) / n);
  return { lower: value - width, middle: value, upper: value + width };
}

// Every state is immutable after publication. Corrections reuse the checkpoint before the changed session.
export class IndicatorSeries {
  readonly spec: Indicator;
  private rows: Sample[] = [];
  private checkpoints: State[] = [];
  private points: Point[] = [];
  constructor(spec: Indicator) {
    this.spec = indicator.parse(spec);
  }
  private calculate(i: number) {
    const state = { ...this.checkpoints[i - 1] };
    const values = advance(this.spec, state, this.rows, i);
    const reason = values ? null : i + 1 < describeIndicator(this.spec).minimum ? "warming" : "flat-range";
    this.checkpoints[i] = state;
    this.points[i] = { time: this.rows[i].time, values, reason };
    return this.points[i];
  }
  update(bar: Sample) {
    const last = this.rows.at(-1);
    const i = last && bar.time <= last.time ? this.rows.findIndex((b) => b.time === bar.time) : this.rows.length;
    if (
      i < 0 ||
      ![bar.time, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite) ||
      bar.high < bar.low ||
      bar.volume < 0 ||
      bar.close <= 0
    )
      throw new Error("Invalid session");
    this.rows[i] = { ...bar };
    for (let j = i; j < this.rows.length; j++) this.calculate(j);
    return this.points.at(-1)!;
  }
  reset() {
    this.rows = [];
    this.points = [];
    this.checkpoints = [];
  }
  history() {
    return this.points.slice();
  }
}
export function calculate(rows: Sample[], spec: Indicator) {
  const series = new IndicatorSeries(spec);
  let time = -Infinity;
  for (const bar of rows) {
    if (bar.time <= time) throw new Error("Sessions must be ordered and unique");
    series.update(bar);
    time = bar.time;
  }
  return series.history();
}
