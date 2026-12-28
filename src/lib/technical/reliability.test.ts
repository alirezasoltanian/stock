import { expect, it } from "vitest";
import { parseLevels } from "./levels";
import { supportSchedule } from "./schedule";
import { adjustedSessions, evaluateAdjusted } from "./watch-service";
import { watchRule } from "./support";

it("keeps grouped rials together and rejects ambiguous lists", () => {
  expect(parseLevels(["39,922 33,541 25,536"])).toEqual([39922, 33541, 25536]);
  expect(parseLevels(["۳۹٬۹۲۲", "٣٣٥٤١", "25536"])).toEqual([39922, 33541, 25536]);
  for (const input of ["39,92", "3e5", "4000,4200", "0x20", "3.5", "۴۰۰۰ 4000"])
    expect(parseLevels([input])).toBeNull();
});
it("recovers the latest Tehran slot across a weekend and before the afternoon correction", () => {
  const friday = supportSchedule(new Date("2026-11-13T12:00Z"));
  expect(friday.last.toISOString()).toBe("2026-11-11T14:45:00.000Z");
  expect(friday.next.toISOString()).toBe("2026-11-14T09:45:00.000Z");
  expect(supportSchedule(friday.next).next.toISOString()).toBe("2026-11-14T14:45:00.000Z");
});
it("replays corrections even if the latest close is unchanged", () => {
  const bars = Array.from({ length: 23 }, (_, i) => ({
    date: "2026-01-" + String(i + 1).padStart(2, "0"),
    final: true,
    quality: "valid" as const,
    price: i === 22 ? 40800 : 48950,
    open: 48950,
    high: 48950,
    low: 38000,
    last: 48950,
    yesterday: 48950,
    volume: 100,
    trades: 1,
    turnover: "100",
    factor: null,
  }));
  const rule = watchRule.parse({
    version: 1,
    basis: "adjusted-close",
    anchorDay: bars[20].date,
    anchorPrice: 48950,
    supports: [39922],
    percent: 3,
    thesis: "",
  });
  const first = evaluateAdjusted(rule, adjustedSessions(bars), null)!;
  expect(first.latest.states).toEqual(["near"]);
  bars[21].price = 38700;
  const corrected = evaluateAdjusted(rule, adjustedSessions(bars), first.latest)!;
  expect(corrected.latest.states).toEqual(["broken"]);
  expect(corrected.latest).toEqual(evaluateAdjusted(rule, adjustedSessions(bars), null)?.latest);
});
