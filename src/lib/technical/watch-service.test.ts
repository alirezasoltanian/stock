import { eq } from "drizzle-orm";
import { barSources } from "@/lib/market/sources";
import daily from "@/lib/market/fixtures/daily-folad.json";
import { folad } from "./folad";
import { supportRun } from "@/db/schema";
import { afterAll, beforeAll, it, expect, vi } from "vitest";
import { createTestDb } from "@/test/db";
import { baleLink, instrument, member, organization, supportEvent, supportWatch, user } from "@/db/schema";
import { readWatches, scanWatches, dispatchWatches } from "./watch-service";
import { step, watchRule, type Session } from "./support";

const rule = watchRule.parse({
  version: 1,
  basis: "raw-close",
  supports: [39922, 33541, 25536],
  percent: 3,
  thesis: "review",
});
let test: Awaited<ReturnType<typeof createTestDb>>;
const now = new Date("2026-11-11T12:00Z");
beforeAll(async () => {
  test = await createTestDb();
  const { db } = test;
  await db.insert(instrument).values({ insCode: "1", name: "نمونه", symbol: "الف", market: "tse", kind: "stock" });
  await db.insert(organization).values({ id: "o", name: "o", slug: "o", createdAt: now });
  for (const id of ["a", "b"]) {
    await db
      .insert(user)
      .values({ id, name: id, email: id + "@a.test", emailVerified: true, createdAt: now, updatedAt: now });
    await db.insert(member).values({ id, organizationId: "o", userId: id, role: "owner", createdAt: now });
    await db
      .insert(supportWatch)
      .values({ organizationId: "o", memberId: id, insCode: "1", rule, start: "2026-11-07" });
  }
  await db.insert(baleLink).values({ organizationId: "o", userId: "a", baleChatId: "123", baleUserId: "42" });
}, 60000);
afterAll(() => test.close());
it("replays Folad and adjusted Energy through scheduled storage without duplicate notifications", async () => {
  const { db, close } = await createTestDb();
  const code = "74003";
  const dates = folad.bars.map((b) => new Date(b.time).toISOString().slice(0, 10));
  const prices = [...Array<number>(24).fill(48950), 40800, 40300, 38700, 34100, 32000, 26000];
  const energy = {
    closingPriceDaily: prices.map((p, i) => ({
      dEven: Number(dates[i].replaceAll("-", "")),
      pClosing: p,
      priceFirst: p,
      priceMax: p,
      priceMin: p,
      pDrCotVal: p,
      priceYesterday: prices[i - 1] ?? p,
      qTotTran5J: 100,
      zTotTran: 1,
      qTotCap: p * 100,
    })),
  };
  const history = vi
    .spyOn(barSources, "history")
    .mockImplementation(async (c) => JSON.stringify(c === code ? energy : daily));
  try {
    await db.insert(organization).values({ id: "o", name: "o", slug: "o", createdAt: now });
    await db
      .insert(user)
      .values({ id: "a", name: "a", email: "a@a.test", emailVerified: true, createdAt: now, updatedAt: now });
    await db.insert(member).values({ id: "a", organizationId: "o", userId: "a", role: "owner", createdAt: now });
    await db.insert(instrument).values([
      { insCode: code, name: "انرژی", symbol: "انرژی", market: "tse", kind: "stock" },
      { insCode: folad.insCode, name: "فولاد", symbol: "فولاد", market: "tse", kind: "stock" },
    ]);
    const common = { organizationId: "o", memberId: "a", start: dates[24] };
    const created = await db
      .insert(supportWatch)
      .values([
        {
          ...common,
          insCode: code,
          rule: watchRule.parse({ ...rule, basis: "adjusted-close", anchorDay: dates[23], anchorPrice: 48950 }),
        },
        {
          ...common,
          insCode: folad.insCode,
          rule: watchRule.parse({
            ...rule,
            supports: [],
            trigger: {
              level: 4500,
              confirm: 1,
              volume: true,
              rearm: true,
              reenter: true,
              direction: "above",
              distance: { unit: "percent", value: 5 },
            },
          }),
        },
      ])
      .returning();
    const snapshot = async () =>
      (await readWatches({ db, organizationId: "o", userId: "a" }))
        .filter((w) => created.some((c) => c.id === w.id))
        .toSorted((a, b) => a.id.localeCompare(b.id));
    await scanWatches(db, undefined, now, true, true);
    const first = await snapshot();
    const energyWatch = first.find((w) => w.symbol === "انرژی")!;
    expect(energyWatch.latest?.states).toEqual(["broken", "broken", "near"]);
    expect(energyWatch.events).toHaveLength(5);
    const steel = first.find((w) => w.symbol === "فولاد")!;
    expect(steel.latest?.trigger).toMatchObject({ breakPrice: 4540, entry: "outside", reference: 4500 });
    expect(steel.events).toHaveLength(2);
    await scanWatches(db, undefined, now, true, true);
    expect(await snapshot()).toEqual(first);
    await scanWatches(db, undefined, now);
    expect(await snapshot()).toEqual(first);
  } finally {
    history.mockRestore();
    await close();
  }
}, 60000);
it("does not repeat inside a zone and reports a gap without inventing a touch", () => {
  const a = step(rule, 48950);
  expect(step(rule, 40800, a.states).changes).toHaveLength(1);
  expect(step(rule, 40500, step(rule, 40800).states).changes).toEqual([]);
  const b = step(rule, 34100, a.states);
  expect(b.changes).toEqual(["شکست حمایت 39922", "ورود به محدودهٔ حمایت 33541"]);
  expect(step(rule, 40100, b.states).states[0]).toBe("broken");
});
it("shares data, catches up once, isolates alerts and retries failures", async () => {
  const { db } = test;
  const prices = [48950, 40800, 40300, 38700, 34100];
  const rows = prices.map((price, i) => ({
    price,
    date: "2026-11-" + String(6 + i).padStart(2, "0"),
    volume: 100,
    yesterday: prices[i - 1] ?? price,
  }));
  const load = vi.fn<() => Promise<typeof rows>>(async () => rows);
  await scanWatches(db, load, now);
  expect(load).toHaveBeenCalledTimes(1);
  await scanWatches(db, load, now);
  expect(await db.select().from(supportEvent)).toHaveLength(6);
  const ctx = { db, organizationId: "o", userId: "a" };
  const [w] = await readWatches(ctx);
  expect(w.events).toHaveLength(3);
  expect(w.latest?.states).toEqual(["broken", "near", "waiting"]);
  expect(await readWatches({ ...ctx, organizationId: "wrong" })).toEqual([]);
  const sendMessage = vi
    .fn<(input: { chatId: string; text: string }) => Promise<{ message_id: number }>>(async () => ({ message_id: 1 }))
    .mockRejectedValueOnce(new Error("offline"));
  await Promise.all([dispatchWatches(db, { sendMessage }, now), dispatchWatches(db, { sendMessage }, now)]);
  expect(sendMessage).toHaveBeenCalledTimes(3);
  await dispatchWatches(db, { sendMessage }, new Date(+now + 300000));
  expect(sendMessage).toHaveBeenCalledTimes(4);
  expect(sendMessage.mock.calls.every(([msg]) => msg.chatId === "123")).toBe(true);
  await scanWatches(db, async () => [...rows, { date: "2026-11-11", price: 24000, yesterday: 100, volume: 10 }], now);
  expect((await readWatches(ctx))[0].issue).toContain("ناپیوستگی");
  expect(await db.select().from(supportEvent)).toHaveLength(6);
  await scanWatches(
    db,
    async () => [...rows, { date: "2026-11-11", price: 24000, yesterday: 34100, volume: 10 }],
    now,
    false,
  );
  expect((await readWatches(ctx))[0].events[0].due).toBeNull();
  await dispatchWatches(db, { sendMessage }, now);
  expect(sendMessage).toHaveBeenCalledTimes(4);
});

it("reconciles corrected closes, suspends pending alerts and fences ambiguous delivery", async () => {
  const { db } = test;
  await db.delete(supportWatch);
  await db.insert(supportWatch).values({ organizationId: "o", memberId: "a", insCode: "1", rule, start: "2026-11-07" });
  const prices = [48950, 40800, 42000];
  const load = async () =>
    prices.map((price, i, a) => ({
      price,
      date: "2026-11-0" + (6 + i),
      yesterday: a[i - 1] ?? price,
      volume: 100,
    }));
  const sendMessage = vi.fn<() => Promise<{ message_id: number }>>(async () => ({ message_id: 123 }));
  await scanWatches(db, load, now);
  await scanWatches(
    db,
    async () => [...(await load()), { price: 40000, date: "2026-11-09", volume: 100, yesterday: 1 }],
    now,
  );
  await dispatchWatches(db, { sendMessage }, now);
  expect(sendMessage).not.toHaveBeenCalled();
  await scanWatches(db, load, now);
  await dispatchWatches(db, { sendMessage }, now);
  expect(sendMessage).toHaveBeenCalledOnce();
  const corrected = async () => {
    const rows = await load();
    rows[1].price = rows[2].yesterday = 44500;
    return rows;
  };
  await scanWatches(db, corrected, now);
  await scanWatches(db, corrected, now);
  const events = () => db.select().from(supportEvent).orderBy(supportEvent.revision);
  const [first, second] = await events();
  expect(first).toMatchObject({ receipt: "123", status: "superseded" });
  expect(second).toMatchObject({ revision: 2, replaces: first.id, payload: null, status: "queued" });
  expect(second.message).toContain("اصلاحیه");
  sendMessage.mockRejectedValueOnce(new Error("timeout"));
  await dispatchWatches(db, { sendMessage }, now);
  await dispatchWatches(db, { sendMessage }, new Date(+now + 600000));
  expect((await events())[1].status).toBe("unknown");
  expect(sendMessage).toHaveBeenCalledTimes(2);
  await scanWatches(db, load, now);
  await db
    .update(supportEvent)
    .set({ status: "sending", attemptId: crypto.randomUUID() })
    .where(eq(supportEvent.revision, 3));
  await dispatchWatches(db, { sendMessage }, now);
  expect((await events())[2].status).toBe("unknown");
  expect(sendMessage).toHaveBeenCalledTimes(2);
  await scanWatches(db, corrected, now);
  sendMessage.mockRejectedValue(new Error("offline"));
  for (let i = 0; i < 6; i++) await dispatchWatches(db, { sendMessage }, new Date(+now + i * 3600000));
  expect((await events())[3]).toMatchObject({ status: "failed", attempts: 5, due: null });
}, 60000);

it("recovers a missed slot once, retries only failed symbols and cancels unsent alerts", async () => {
  const { db } = test;
  await db.delete(supportWatch);
  await db.insert(instrument).values({ insCode: "2", name: "نمونه دوم", symbol: "ب", market: "tse", kind: "stock" });
  for (const insCode of ["1", "2"])
    await db.insert(supportWatch).values({ organizationId: "o", memberId: "a", insCode, rule, start: "2026-11-07" });
  let price = 40800;
  const load = vi.fn<(code: string) => Promise<Session[]>>(async (code: string) => {
    if (code === "2" && price === 40800) throw new Error("offline");
    return [
      { price: 48950, date: "2026-11-06", volume: 100, yesterday: 48950 },
      { price, date: "2026-11-08", volume: 100, yesterday: 48950 },
    ];
  });
  const tick = (ms: number) => scanWatches(db, load, new Date(+now + ms), true, true);
  await tick(0);
  await tick(60000);
  expect(load).toHaveBeenCalledTimes(2);
  price = 44000;
  await tick(120000);
  expect(load.mock.calls.at(-1)).toEqual(["2"]);
  expect(load).toHaveBeenCalledTimes(3);
  expect((await db.select().from(supportRun)).every((r) => r.completed)).toBe(true);
  await tick(3 * 3600000);
  expect(load).toHaveBeenCalledTimes(5);
  expect((await db.select().from(supportEvent).orderBy(supportEvent.revision)).map((e) => e.status)).toEqual([
    "superseded",
    "cancelled",
  ]);
}, 60000);
