import { it, expect } from "vitest";
import { advanceTrigger, condition, matches, triggerRule, type TriggerState, type TriggerRule } from "./trigger";
import { advanceWatch, watchRule } from "./support";
import { folad, example } from "./folad";
import { replay } from "./replay";
import { adjustedSessions, evaluateAdjusted } from "./watch-service";
import { parseScenario } from "./scenario-form";

const rule = triggerRule.parse({
  level: 1000,
  direction: "above",
  distance: { unit: "percent", value: 5 },
  volume: false,
  reenter: true,
  rearm: true,
  confirm: 1,
});
function run(prices: number[], overrides: Partial<TriggerRule> = {}) {
  let state: TriggerState | undefined;
  return prices.map((price, i) => {
    const next = advanceTrigger(
      { ...rule, ...overrides },
      { date: "2026-01-" + String(i + 1).padStart(2, "0"), price, volumeRatio: 1 },
      state,
    );
    state = next.state;
    return next;
  });
}
it.each([
  { prices: [990, 1010, 1050], entry: "active", pattern: "confirmed", fires: 1 },
  { prices: [990, 1060], entry: "outside", pattern: "confirmed", fires: 1 },
  { prices: [990, 1010, 1060, 1030], entry: "active", pattern: "confirmed", fires: 1 },
  { prices: [990, 1010, 1000], entry: "waiting", pattern: "invalidated", fires: 1 },
  { prices: [1060, 1070], entry: "waiting", pattern: "waiting", fires: 0 },
])("accepts $prices without duplicate breakouts", ({ prices, entry, pattern, fires }) => {
  const results = run(prices);
  const last = results.at(-1)!.state;
  expect(last).toMatchObject({ entry, pattern });
  expect(results.filter((x) => x.fired)).toHaveLength(fires);
  expect([last.reference, last.breakPrice, last.breakDay]).toEqual(
    fires ? [1000, prices[1], "2026-01-02"] : [undefined, undefined, undefined],
  );
  expect(advanceTrigger(rule, { date: last.day, price: last.close, volumeRatio: 1 }, last)).toMatchObject({
    state: last,
    fired: false,
    changes: [],
  });
});
it("separates confirmation, expiry, invalidation, re-entry and rearming", () => {
  expect(run([990, 1010, 1020, 1021], { confirm: 2, ttl: 1 }).map((x) => x.state.pattern)).toEqual([
    "waiting",
    "forming",
    "confirmed",
    "expired",
  ]);
  expect(run([990, 1060, 1020], { reenter: false }).at(-1)?.state.entry).toBe("outside");
  for (const rearm of [true, false])
    expect(run([990, 1010, 990, 1010], { rearm }).filter((x) => x.fired)).toHaveLength(rearm ? 2 : 1);
  expect(run([1010, 950], { direction: "below" }).at(-1)?.state.entry).toBe("active");
  const entry = condition.parse({
    mode: "all",
    tests: [
      { op: "gt", level: 1015 },
      { op: "inside", lower: 1010, upper: 1030 },
    ],
  });
  const invalidate = condition.parse({
    mode: "any",
    tests: [
      { op: "lt", level: 990 },
      { op: "eq", level: 980 },
    ],
  });
  expect(run([990, 1010, 1020, 995, 980], { entry, invalidate }).map((x) => x.state.entry)).toEqual([
    "waiting",
    "blocked",
    "active",
    "outside",
    "waiting",
  ]);
  const prior = run([990])[0].state;
  const bar = { date: "2026-01-02", price: 1010, high: 1015, low: 995, volumeRatio: 1.2 };
  expect(
    matches(
      condition.parse({
        mode: "all",
        tests: [
          { op: "touch", level: 1000 },
          { op: "near", level: 1000, percent: 1 },
          { op: "crossAbove", level: 1000 },
          { op: "volumeAboveMean" },
        ],
      }),
      bar,
      prior,
    ),
  ).toBe(true);
  expect(
    matches(condition.parse({ mode: "any", tests: [{ op: "crossBelow", level: 980 }] }), { ...bar, price: 970 }, prior),
  ).toBe(true);
});
it("replays adjusted Energy levels and optional recovery without equating proximity with entry", () => {
  const prices = [...Array<number>(21).fill(48950), 40800, 40300, 38700, 34100, 32000, 26000];
  const rows = adjustedSessions(
    prices.map((price, i) => ({
      date: "2026-01-" + String(i + 1).padStart(2, "0"),
      price,
      open: price,
      high: price,
      low: price,
      last: price,
      volume: 100,
      yesterday: prices[i - 1] ?? price,
      trades: 1,
      turnover: "100",
      final: true,
      quality: "valid",
      factor: null,
    })),
  );
  const energy = watchRule.parse({
    version: 1,
    basis: "adjusted-close",
    anchorDay: rows[20].date,
    anchorPrice: 48950,
    supports: [39922, 33541, 25536],
    percent: 3,
    resistance: 62061,
    thesis: "انرژی",
    recover: true,
  });
  const result = evaluateAdjusted(energy, rows, null)!;
  expect(result.events.map((x) => x.price)).toEqual([40800, 38700, 34100, 32000, 26000]);
  expect(result.latest.states).toEqual(["broken", "broken", "near"]);
  expect(result.latest.trigger).toBeUndefined();
  expect(result.latest.resistance).toBe(62061);
  expect(evaluateAdjusted(energy, rows, result.latest)).toEqual(result);
  const recovery = advanceWatch(energy, { date: "2026-01-28", price: 34200, rsi: null, volumeRatio: 1 }, result.latest);
  expect(recovery.changes).toContain("بازیابی حمایت 33541");
});
it("matches the Folad chart and keeps per-level margins associated after sorting", () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    symbol: "فولاد",
    basis: "raw-close",
    percent: "3",
    breakout: "۴۵۰۰",
    distance: "5",
    volume: "1",
    reenter: "1",
    rearm: "1",
    thesis: "فولاد",
  }))
    form.set(key, value);
  form.append("levels", "۳۰۰۰");
  form.append("levels", "۳۵۰۰");
  form.append("margin", "2");
  form.append("margin", "1");
  const parsed = parseScenario(form)!;
  expect(parsed.margins).toEqual([1, 2]);
  let state: TriggerState | undefined;
  const results = replay(folad, example);
  for (const row of results) {
    const result = advanceTrigger(
      parsed.trigger!,
      {
        date: new Date(row.bar.time).toISOString(),
        price: row.bar.close,
        volumeRatio: row.volumeMean ? row.bar.volume / row.volumeMean : null,
      },
      state,
    );
    expect(result.fired).toBe(row.fired);
    expect(result.state.entry).toBe(row.status === "warming" ? "waiting" : row.status);
    state = result.state;
  }
  expect(state).toMatchObject({ breakPrice: 4540, entry: "outside" });
});
