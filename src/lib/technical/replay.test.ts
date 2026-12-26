import { describe, expect, it } from "vitest";
import { resolveLine, scenario, series } from "./contracts";
import { example, folad } from "./folad";
import { replay } from "./replay";

describe("Folad replay", () => {
  it("round trips a versioned price reference and rejects ambiguity", () => {
    const saved = scenario.parse(JSON.parse(JSON.stringify(example)));
    expect(resolveLine(saved.line, example.line)).toEqual(saved.line);
    expect(() => resolveLine({ ...saved.line, revision: 2 }, example.line)).toThrow("نسخهٔ خط");
    expect(replay(folad, saved)).toEqual(replay(folad, example));
    expect(scenario.safeParse({ ...example, distance: { value: 5 } }).success).toBe(false);
    expect(series.safeParse({ ...folad, bars: folad.bars.toReversed() }).success).toBe(false);
    expect(() => replay(folad, { ...example, basis: "last" })).toThrow("سری با قانون");
  });
  it("uses only prior volume, keeps a signal and does not rewrite preceding events", () => {
    const rows = replay(folad, example);
    expect(rows).toHaveLength(30);
    expect(rows[13].rsi).toBeNull();
    expect(rows[14].rsi).toBeCloseTo(68.61313869);
    expect(rows[26].sma).toBe(4245);
    expect(rows[26].volumeMean).toBeCloseTo(2740673767.2);
    expect(rows.filter((r) => r.fired).map((r) => r.bar.close)).toEqual([4540]);
    expect(rows.slice(25).map((r) => r.status)).toEqual(["waiting", "active", "active", "outside", "outside"]);
    for (let i = 1; i < rows.length; i++)
      expect(replay({ ...folad, bars: folad.bars.slice(0, i) }, example)).toEqual(rows.slice(0, i));
  });
  it("requires excess volume, includes the cap, re-enters without alerting, then invalidates", () => {
    const bars = [...Array<number>(20).fill(4400), 4501, 4500, 4520, 4725, 4726, 4610, 4500].map((close, i) => ({
      ...folad.bars[i],
      close,
      volume: i === 22 ? 101 : 100,
    }));
    const rows = replay({ ...folad, bars }, example);
    expect(rows.slice(20).map((r) => r.status)).toEqual([
      "waiting",
      "waiting",
      "active",
      "active",
      "outside",
      "active",
      "invalidated",
    ]);
    expect(rows.filter((r) => r.fired)).toHaveLength(1);
    expect(replay({ ...folad, bars }, { ...example, allowReentry: false })[25].status).toBe("outside");
  });
});
