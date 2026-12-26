import { strict as assert } from "node:assert";
import { RSI, SMA } from "trading-signals";
import { RSI as OtherRSI, SMA as OtherSMA } from "technicalindicators";
import { folad } from "../src/lib/technical/folad";

const prices = folad.bars.map((b) => b.close);
function incremental() {
  const sma = new SMA(10);
  const rsi = new RSI(14);
  return prices.map((p) => [sma.add(p), rsi.add(p)]);
}
function alternative() {
  const sma = new OtherSMA({ period: 10, values: [] });
  const rsi = new OtherRSI({ period: 14, values: [] });
  return prices.map((p) => [sma.nextValue(p) ?? null, rsi.nextValue(p) ?? null]);
}
const a = incremental(),
  b = alternative();
for (const [i, name] of ["SMA10", "RSI14"].entries()) {
  const errors = a.flatMap((row, k) => {
    const x = row[i],
      y = b[k][i];
    assert.equal(x === null, y === null);
    return x === null || y === null ? [] : [Math.abs(x - y)];
  });
  console.log(name, { count: errors.length, maxDelta: Math.max(...errors), last: [a.at(-1)?.[i], b.at(-1)?.[i]] });
  assert.ok(Math.max(...errors) < 0.00501);
}
for (const fn of [incremental, alternative]) {
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    for (let j = 0; j < 1000; j++) fn();
    samples.push(performance.now() - start);
  }
  console.log(fn.name, "median ms per 1000 runs", samples.toSorted((x, y) => x - y)[3]);
}
