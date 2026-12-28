import { expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db";
import { instrument, member, organization, supportEvent, supportWatch, user } from "@/db/schema";
import { barSources } from "@/lib/market/sources";
import daily from "@/lib/market/fixtures/daily-folad.json";
import { previewAdjusted, registerWatch } from "./actions";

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
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await close();
  }
}, 60000);
