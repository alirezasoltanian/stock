import { afterAll, beforeAll, it, expect, vi } from "vitest";
import { createTestDb } from "@/test/db";
import { baleLink, instrument, member, organization, supportEvent, supportWatch, user } from "@/db/schema";
import { readWatches, scanWatches, dispatchWatches } from "./watch-service";
import { step, watchRule } from "./support";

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
  await scanWatches(db, async () => [...rows, { date: "2026-11-11", price: 24000, yesterday: 34100, volume: 10 }], now, false);
  expect((await readWatches(ctx))[0].events[0].due).toBeNull();
  await dispatchWatches(db, { sendMessage }, now);
  expect(sendMessage).toHaveBeenCalledTimes(4);
});
