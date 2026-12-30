import { expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db";
import { instrument, marketBar, priceDaily, marketBarSync } from "@/db/schema";
import daily from "./fixtures/daily-folad.json";
import dividends from "./fixtures/adjust-folad.json";
import capital from "./fixtures/sharechange-folad.json";
import { adjustedBars, parseBars, reconcile, factors } from "./technical-bars";
import { revisions, syncBars, verifiedTail } from "./bar-service";
import { adjustedSessions, evaluateAdjusted } from "../technical/watch-service";
import { watchRule } from "../technical/support";
import { member, organization, user, supportWatch, supportEvent } from "@/db/schema";
import { scanWatches } from "../technical/watch-service";
import { barSources } from "./sources";

const now = new Date("2026-11-11T12:00Z");
const raw = JSON.stringify(daily);
const bars = parseBars(raw, now);
it("identifies the session when the last trade exceeds the reported high", () => {
  const row = { ...daily.closingPriceDaily[0], dEven: 20251210, priceFirst: 339985,
    priceMax: 344827, priceMin: 337855, pClosing: 345711, pDrCotVal: 350140 };
  expect(() => parseBars(JSON.stringify({ closingPriceDaily: [row] }), now)).toThrow(
    /Invalid OHLC on 2025-12-10.*high=344827.*last=350140/,
  );
});
it("preserves separate TSETMC prices, date order, turnover and session status", () => {
  expect(bars).toHaveLength(30);
  expect(bars.filter((b) => b.last !== b.price)).toHaveLength(17);
  expect(bars.every((b, i) => !i || b.date > bars[i - 1].date)).toBe(true);
  expect(bars.find((b) => b.date === "2026-11-04")).toMatchObject({
    price: 4290,
    last: 4330,
    open: 4240,
    high: 4330,
    low: 4140,
    volume: 1397098412,
    trades: 16887,
    turnover: "5996217957060",
  });
  expect(parseBars(raw, new Date("2026-11-11T08:30Z")).at(-1)?.final).toBe(false);
  const sample = daily.closingPriceDaily[0];
  expect(
    parseBars(JSON.stringify({ closingPriceDaily: [sample, sample, { ...sample, zTotTran: 0 }] }), now),
  ).toHaveLength(1);
  expect(
    parseBars(
      JSON.stringify({ closingPriceDaily: [sample] }).replace(String(sample.qTotCap), "9007199254740993"),
      now,
    )[0].turnover,
  ).toBe("9007199254740993");
});
it("validates real dividend and share factors against a reopening reference", () => {
  const events = factors(JSON.stringify(dividends), JSON.stringify(capital));
  const base = { ...bars[0], date: "2026-08-02", price: 2604 };
  const after = { ...bars[1], date: "2026-08-04", yesterday: 2549 };
  const verified = reconcile([base, after], events);
  expect(verified[1].factor?.source).toBe("priceAdjust");
  expect(adjustedBars(verified).map((b) => b.price)).toEqual([2549, after.price]);
  const shares = reconcile(
    [
      { ...base, date: "2026-03-29", price: 3870 },
      { ...after, date: "2026-03-31", yesterday: 3000 },
    ],
    events,
  );
  expect(shares[1].factor?.source).toBe("shareChange");
  expect(() => adjustedBars(reconcile([base, after], []))).toThrow("Unverified");
  expect(() => verifiedTail(reconcile([...bars.slice(0, 21), { ...bars[21], yesterday: 1 }], []))).toThrow("۲۱");
});
it("rebases the support at the ex-date, without changing prior alerts", () => {
  const rows = bars.map((b, i) => ({
    ...b,
    price: i < 25 ? 5000 : i === 25 ? 2500 : 2040,
    yesterday: i < 25 ? 5000 : i <= 26 ? 2500 : 2040,
  }));
  const history = reconcile(rows, [{ source: "shareChange", numerator: 1, denominator: 2, eventDay: rows[25].date }]);
  const rule = watchRule.parse({
    version: 1,
    basis: "adjusted-close",
    anchorDay: rows[21].date,
    anchorPrice: 5000,
    percent: 3,
    supports: [4000],
    thesis: "",
  });
  const before = evaluateAdjusted(rule, adjustedSessions(history.slice(0, 25)), null)!;
  const later = evaluateAdjusted(rule, adjustedSessions(history), before.latest)!;
  expect(later.latest.levels).toEqual([2000]);
  expect(later.events.map((e) => e.date)).toEqual([rows[26].date]);
  expect(later).toEqual(evaluateAdjusted(rule, adjustedSessions(history), null));
  expect(evaluateAdjusted(rule, adjustedSessions(reconcile(rows, [])), before.latest)).toBeNull();
});
it("resumes versioned imports, preserves raw ledger and rejects truncated history", async () => {
  const { db, close } = await createTestDb();
  try {
    const code = "46348559193224090";
    await db.insert(instrument).values({ insCode: code, name: "فولاد", symbol: "فولاد", kind: "stock", market: "tse" });
    const source = {
      history: vi.fn<() => Promise<string>>().mockResolvedValue(raw),
      dividends: async () => JSON.stringify(dividends),
      capital: async () => JSON.stringify(capital),
    };
    await syncBars(db, code, now, source);
    await syncBars(db, code, now, source);
    expect(await db.select().from(marketBar)).toHaveLength(30);
    const revised = structuredClone(daily);
    revised.closingPriceDaily[0].zTotTran++;
    source.history.mockResolvedValueOnce(JSON.stringify(revised));
    await syncBars(db, code, now, source);
    expect(await db.select().from(marketBar)).toHaveLength(31);
    expect((await revisions(db, code)).at(-1)?.revision).toBe(2);
    expect(await db.select().from(priceDaily)).toHaveLength(0);
    source.history.mockResolvedValueOnce(JSON.stringify({ closingPriceDaily: daily.closingPriceDaily.slice(1) }));
    await expect(syncBars(db, code, now, source)).rejects.toThrow("Incomplete history");
    expect((await db.select().from(marketBarSync))[0].complete).toBe(false);
    await db.insert(organization).values({ id: "org", name: "org", slug: "org", createdAt: now });
    await db
      .insert(user)
      .values({ id: "u", name: "u", email: "u@test.com", emailVerified: true, createdAt: now, updatedAt: now });
    await db.insert(member).values({ id: "m", userId: "u", organizationId: "org", role: "owner", createdAt: now });
    const rule = watchRule.parse({
      version: 1,
      basis: "adjusted-close",
      anchorDay: bars.at(-1)!.date,
      anchorPrice: 4950,
      supports: [4000],
      percent: 3,
      thesis: "test",
    });
    await db
      .insert(supportWatch)
      .values({ organizationId: "org", memberId: "m", insCode: code, rule, start: "2026-11-12" });
    const newBar = {
      ...daily.closingPriceDaily[0],
      dEven: 20261114,
      priceYesterday: 2475,
      pClosing: 2040,
      priceFirst: 2040,
      pDrCotVal: 2040,
      priceMax: 2040,
      priceMin: 2040,
    };
    vi.spyOn(barSources, "history").mockResolvedValue(
      JSON.stringify({ closingPriceDaily: [newBar, ...daily.closingPriceDaily] }),
    );
    vi.spyOn(barSources, "capital").mockResolvedValue(
      JSON.stringify({ instrumentShareChange: [{ dEven: 20261113, numberOfShareNew: 200, numberOfShareOld: 100 }] }),
    );
    vi.spyOn(barSources, "dividends").mockResolvedValue('{"priceAdjust":[]}');
    const next = new Date("2026-11-14T12:00Z");
    await scanWatches(db, undefined, next, false);
    await scanWatches(db, undefined, next, false);
    expect((await db.select().from(supportWatch))[0].latest).toMatchObject({ levels: [2000], states: ["near"] });
    expect(await db.select().from(supportEvent)).toHaveLength(1);
    expect(await db.select().from(priceDaily)).toHaveLength(0);
    vi.restoreAllMocks();
  } finally {
    await close();
  }
}, 60000);
