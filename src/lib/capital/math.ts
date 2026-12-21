/**
 * Exact BigInt proportional allocation (largest remainder method) and XIRR (money-weighted return).
 */

/**
 * Splits `total` proportionally across positive `weights` so the sum of parts equals `total` exactly.
 * Works for non-negative `total` and non-negative `weights`.
 */
export function distributeBigInt(total: bigint, weights: bigint[]): bigint[] {
  if (weights.length === 0) return [];
  const weightSum = weights.reduce((sum, w) => sum + (w > 0n ? w : 0n), 0n);
  if (total === 0n || weightSum === 0n) return weights.map(() => 0n);

  const negative = total < 0n;
  const absTotal = negative ? -total : total;

  const shares = weights.map((w, index) => {
    const safeWeight = w > 0n ? w : 0n;
    const numerator = absTotal * safeWeight;
    return {
      index,
      quotient: numerator / weightSum,
      remainder: numerator % weightSum,
    };
  });

  let assigned = shares.reduce((sum, item) => sum + item.quotient, 0n);
  const leftover = absTotal - assigned;

  if (leftover > 0n) {
    const byRemainder = shares.toSorted((a, b) => (b.remainder > a.remainder ? 1 : b.remainder < a.remainder ? -1 : a.index - b.index));
    for (let i = 0n; i < leftover; i++) {
      byRemainder[Number(i)].quotient += 1n;
      assigned += 1n;
    }
  }

  return shares.map((item) => (negative ? -item.quotient : item.quotient));
}

export type DatedCashFlow = {
  /** ISO date YYYY-MM-DD */
  date: string;
  /** Negative for investor outflows (deposits into market), positive for inflows (withdrawals & terminal value). */
  amount: number;
};

function parseIsoDays(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/**
 * Annualized Money-Weighted Return (XIRR) for irregular dated cash flows.
 * Returns null if flows are insufficient, all same sign, or cover less than 1 day.
 */
export function xirr(flows: DatedCashFlow[]): number | null {
  const nonZero = flows.filter((flow) => Math.abs(flow.amount) > 1e-6);
  if (nonZero.length < 2) return null;

  const hasPositive = nonZero.some((flow) => flow.amount > 0);
  const hasNegative = nonZero.some((flow) => flow.amount < 0);
  if (!hasPositive || !hasNegative) return null;

  const points = nonZero
    .map((flow) => ({ day: parseIsoDays(flow.date), amount: flow.amount }))
    .toSorted((a, b) => a.day - b.day);
  const startDay = points[0].day;
  const endDay = points[points.length - 1].day;
  if (endDay - startDay < 1) return null;

  const years = points.map((point) => ({ t: (point.day - startDay) / 365, amount: point.amount }));

  const npv = (rate: number) => {
    const base = 1 + rate;
    if (base <= 0) return Number.NaN;
    let sum = 0;
    for (const item of years) sum += item.amount / Math.pow(base, item.t);
    return sum;
  };

  const dNpv = (rate: number) => {
    const base = 1 + rate;
    if (base <= 0) return Number.NaN;
    let sum = 0;
    for (const item of years) {
      if (item.t === 0) continue;
      sum -= (item.t * item.amount) / Math.pow(base, item.t + 1);
    }
    return sum;
  };

  // Try Newton-Raphson from a few reasonable starting guesses.
  for (const guess of [0.1, 0.3, -0.2, 1.0]) {
    let rate = guess;
    for (let iter = 0; iter < 60; iter++) {
      const value = npv(rate);
      if (!Number.isFinite(value)) break;
      if (Math.abs(value) < 1e-5) {
        if (rate > -0.9999 && rate < 1000) return rate;
        break;
      }
      const deriv = dNpv(rate);
      if (!Number.isFinite(deriv) || Math.abs(deriv) < 1e-12) break;
      const next = rate - value / deriv;
      if (next <= -0.9999 || next > 1000) break;
      if (Math.abs(next - rate) < 1e-9) return next;
      rate = next;
    }
  }

  // Bisection fallback across [-0.999, 100].
  const brackets = [-0.999, -0.9, -0.5, 0, 0.25, 0.5, 1, 2, 5, 10, 50, 100];
  for (let i = 0; i < brackets.length - 1; i++) {
    let low = brackets[i];
    let high = brackets[i + 1];
    let fLow = npv(low);
    const fHigh = npv(high);
    if (!Number.isFinite(fLow) || !Number.isFinite(fHigh)) continue;
    if (fLow * fHigh > 0) continue;
    for (let iter = 0; iter < 80; iter++) {
      const mid = (low + high) / 2;
      const fMid = npv(mid);
      if (Math.abs(fMid) < 1e-5 || Math.abs(high - low) < 1e-9) return mid;
      if (fLow * fMid <= 0) high = mid;
      else {
        low = mid;
        fLow = fMid;
      }
    }
    return (low + high) / 2;
  }

  return null;
}
