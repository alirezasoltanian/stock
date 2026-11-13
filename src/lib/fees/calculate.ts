/**
 * Trade fees from the dated fee schedule. Each component is
 * min(value x rate, cap), rounded half up to a whole rial.
 * The rounding rule is not published; calibrate it against a real broker statement.
 */

export type FeeRateRow = {
  market: string;
  kind: string;
  side: "buy" | "sell";
  component: string;
  /** Decimal fraction as text, e.g. "0.00304". */
  rate: string;
  capRial: bigint | null;
  /** ISO date (yyyy-mm-dd). */
  effectiveFrom: string;
};

export type FeeQuery = {
  market: string;
  kind: string;
  side: "buy" | "sell";
  valueRial: bigint;
  /** Trade date, ISO yyyy-mm-dd. */
  on: string;
};

export type FeeResult = {
  /** False when no schedule exists for this market, kind and side. */
  known: boolean;
  components: { component: string; amountRial: bigint }[];
  /** Sum of all components except tax. */
  feeRial: bigint;
  taxRial: bigint;
};

function parseRate(rate: string) {
  const [whole, fraction = ""] = rate.trim().split(".");
  const scale = 10n ** BigInt(fraction.length);
  return { numerator: BigInt(whole || "0") * scale + BigInt(fraction || "0"), denominator: scale };
}

function roundHalfUp(numerator: bigint, denominator: bigint) {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export function computeFees(query: FeeQuery, rates: FeeRateRow[]): FeeResult {
  const latest = new Map<string, FeeRateRow>();
  for (const row of rates) {
    if (row.market !== query.market || row.kind !== query.kind || row.side !== query.side) continue;
    if (row.effectiveFrom > query.on) continue;
    const current = latest.get(row.component);
    if (!current || current.effectiveFrom < row.effectiveFrom) latest.set(row.component, row);
  }

  const components = [...latest.values()].map((row) => {
    const { numerator, denominator } = parseRate(row.rate);
    const raw = roundHalfUp(query.valueRial * numerator, denominator);
    return { component: row.component, amountRial: row.capRial !== null && raw > row.capRial ? row.capRial : raw };
  });

  const taxRial = components.find((c) => c.component === "tax")?.amountRial ?? 0n;
  const feeRial = components.filter((c) => c.component !== "tax").reduce((sum, c) => sum + c.amountRial, 0n);
  return { known: components.length > 0, components, feeRial, taxRial };
}
