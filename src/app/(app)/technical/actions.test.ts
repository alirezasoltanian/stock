import { expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db";
import { instrument, member, organization, supportEvent, supportWatch, user } from "@/db/schema";
import { barSources } from "@/lib/market/sources";
import daily from "@/lib/market/fixtures/daily-folad.json";
import { changeLifecycle, previewAdjusted, registerWatch } from "./actions";
import { scanWatches, readWatches, dispatchWatches } from "@/lib/technical/watch-service";

const workspace = vi.hoisted(() => vi.fn<() => unknown>());
vi.mock("@/lib/auth/workspace-ctx", () => ({ workspaceCtx: workspace }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn<() => void>() }));

it("binds adjusted watches to the exact preview and never alerts on registration", async () => {
  const { db, close } = await createTestDb();
  const now = new Date("2026-11-11T12:00Z");
  try {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    workspace.mockReturnValue({ ctx: { db, organizationId: "o", userId: "u" }, user: { id: "u" } });
    await db.insert(user).values({
      id: "u",
      name: "test",
      email: "u@test.local",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(organization).values({ id: "o", name: "org", slug: "org", createdAt: now });
    await db.insert(member).values({ id: "m", userId: "u", organizationId: "o", role: "owner", createdAt: now });
    await db.insert(instrument).values({
      insCode: "46348559193224090",
      symbol: "فولاد",
      name: "فولاد",
      market: "tse",
      kind: "stock",
    });
    vi.spyOn(barSources, "history").mockResolvedValue(JSON.stringify(daily));
    const data = await previewAdjusted("فولاد");
    if (!data.bars) throw new Error(data.error);
    expect(data.bars).toHaveLength(30);
    const form = new FormData();
    for (const field of ["code", "stamp", "day", "price", "symbol"] as const) form.set(field, String(data[field]));
    form.set("basis", "adjusted-close");
    form.set("levels", "۴٬۹۰۰ 4,200");
    form.set("confirmedDay", "2020-01-01");
    form.set("percent", "۳");
    form.set("thesis", "آزمون");
    expect(await registerWatch("", form)).toContain("تأیید");
    form.set("confirmedDay", data.day);
    form.set("price", "5000");
    await registerWatch("", form);
    expect(await db.select().from(supportWatch)).toHaveLength(0);
    form.set("price", String(data.price));
    expect(await registerWatch("", form)).toContain("ثبت شد");
    const [watch] = await db.select().from(supportWatch);
    expect(watch.latest?.states).toEqual(["near", "waiting"]);
    expect(watch.latest?.samples).toBe(30);
    expect(watch.latest?.rsiDelta).toBeGreaterThan(1);
    expect(watch.latest?.historyStart).toBe(new Date(data.bars[0].time).toISOString().slice(0, 10));
    expect(await db.select().from(supportEvent)).toHaveLength(0);
    const raw = new FormData();
    for (const [k, v] of Object.entries({
      symbol: "فولاد",
      basis: "raw-close",
      breakout: "4500",
      distance: "5",
      percent: "0",
      thesis: "شکست فولاد",
      reenter: "1",
      rearm: "1",
    }))
      raw.set(k, v);
    expect(await registerWatch("", raw)).toContain("ثبت شد");
    const ctx = { db, organizationId: "o", userId: "u" };
    const active = async () => (await readWatches(ctx)).find((w) => w.rule.trigger && w.lifecycle === "active");
    const breakout = (await active())!;
    expect(await readWatches(ctx)).toHaveLength(2);
    const change = new FormData();
    change.set("watch", breakout.id);
    change.set("action", "pause");
    await changeLifecycle(change);
    const load = vi.fn<() => Promise<{ date: string; price: number; volume: number; yesterday: number }[]>>(async () =>
      [4400, 4540, 4800, 4600].map((price, i, prices) => ({
        price,
        volume: 100,
        yesterday: prices[i - 1] ?? price,
        date: "2026-11-" + (11 + i),
      })),
    );
    const at = new Date("2026-11-14T12:00Z");
    await scanWatches(db, load, at);
    expect(await db.select().from(supportEvent)).toHaveLength(0);
    change.set("action", "resume");
    await changeLifecycle(change);
    await scanWatches(db, load, at);
    await scanWatches(db, load, at);
    expect((await active())?.latest?.trigger).toMatchObject({ entry: "active", reference: 4500, breakPrice: 4540 });
    expect((await active())?.events).toHaveLength(3);
    raw.set("previous", breakout.id);
    raw.set("change", "اصلاح سطح شکست");
    raw.set("breakout", "4650");
    raw.set("until", "2026-11-15");
    await db.insert(organization).values({ id: "other", name: "other", slug: "other", createdAt: now });
    await db
      .insert(member)
      .values({ id: "other", userId: "u", organizationId: "other", role: "owner", createdAt: now });
    workspace.mockReturnValue({ ctx: { ...ctx, organizationId: "other" }, user: { id: "u" } });
    change.set("action", "archive");
    await changeLifecycle(change);
    expect(await registerWatch("", raw)).toContain("قابل تغییر نیست");
    expect(await active()).toBeDefined();
    workspace.mockReturnValue({ ctx, user: { id: "u" } });
    expect(await registerWatch("", raw)).toContain("ثبت شد");
    expect(await registerWatch("", raw)).toContain("قابل تغییر نیست");
    expect(await active()).toMatchObject({ revision: 2, family: breakout.family, changeNote: "اصلاح سطح شکست" });
    expect((await readWatches(ctx)).find((w) => w.id === breakout.id)).toMatchObject({
      lifecycle: "archived",
      revision: 1,
    });
    const sendMessage = vi.fn<() => Promise<{ message_id: number }>>(async () => ({ message_id: 1 }));
    await dispatchWatches(db, { sendMessage }, at);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(await db.select().from(supportEvent)).toHaveLength(3);
    expect((await db.select().from(supportEvent)).every((e) => e.status === "cancelled" && e.due === null)).toBe(true);
    await scanWatches(db, load, new Date("2026-11-16T12:00Z"));
    expect((await readWatches(ctx)).find((w) => w.revision === 2)?.lifecycle).toBe("expired");
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await close();
  }
}, 60000);
