import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "@/test/db";
import {
  instrument,
  member,
  organization,
  user,
  baleLink,
  ledgerEntry,
  supportWatch,
  supportEvent,
  watchProposal,
} from "@/db/schema";
import { decideWatch, pendingWatches, proposeWatch } from "./proposals";
import { reviewEvents, recordOpinion } from "./journal";
import { proposeFromChat } from "./watch-tools";
import { readWatches, dispatchWatches, scanWatches } from "./watch-service";
import { handleBaleUpdate, type BaleHandlerDeps } from "@/lib/bale/bot";
import type { MarketSources } from "@/lib/market/sources";
import { registerWatch, reviewWatchProposal } from "@/app/(app)/technical/actions";
import { tehranDate } from "@/lib/dates";
import { syncBars } from "@/lib/market/bar-service";
import daily from "@/lib/market/fixtures/daily-folad.json";

const workspace = vi.hoisted(() => vi.fn<() => unknown>());
vi.mock("@/lib/auth/workspace-ctx", () => ({ workspaceCtx: workspace }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn<() => void>() }));
let test: Awaited<ReturnType<typeof createTestDb>>;
const ctx = (userId = "a") => ({ db: test.db, userId, organizationId: "org" });
const sources = {} as MarketSources;
const draft = {
  action: "create" as const,
  symbol: "فولاد",
  basis: "raw-close" as const,
  unit: "تومان" as const,
  supports: ["۴۵۰"],
  percent: "۳٪",
  reason: "بررسی بازگشت",
};
beforeAll(async () => {
  test = await createTestDb();
  const { db } = test;
  const createdAt = new Date();
  await db.insert(organization).values({ id: "org", name: "test", slug: "test", createdAt });
  for (const id of ["a", "b", "viewer"]) {
    await db
      .insert(user)
      .values({ id, email: id + "@a.test", emailVerified: true, name: id, createdAt, updatedAt: createdAt });
    await db
      .insert(member)
      .values({ id, organizationId: "org", userId: id, role: id === "viewer" ? "viewer" : "owner", createdAt });
  }
  await db.insert(instrument).values({ symbol: "فولاد", name: "فولاد", insCode: "123", market: "tse", kind: "stock" });
  await db.insert(baleLink).values({ organizationId: "org", userId: "a", baleChatId: "777", baleUserId: "777" });
  workspace.mockReturnValue({ ctx: ctx(), user: { id: "a" } });
}, 60000);
afterAll(() => test.close());

it("web draft -> private Bale approval -> worker replay -> independent review and fresh conversation", async () => {
  const { db } = test;
  const form = new FormData();
  for (const [k, v] of Object.entries({
    basis: "raw-close",
    mode: "proposal",
    symbol: "فولاد",
    percent: "0",
    thesis: "شکست آزمایشی",
    breakout: "۴۵۰۰",
    distance: "۵",
    reenter: "1",
    rearm: "1",
  }))
    form.set(k, v);
  expect(await registerWatch("", form)).toContain("پیشنهاد");
  const [p] = await pendingWatches(ctx());
  expect(await readWatches(ctx())).toHaveLength(0);
  const sendMessage = vi.fn<(v: { chatId: string; text: string }) => Promise<{ message_id: number }>>(async () => ({
    message_id: 55,
  }));
  const deps = {
    db,
    sources,
    bale: { sendMessage, answerCallbackQuery: async () => {}, editMessageReplyMarkup: async () => {} },
  } as unknown as BaleHandlerDeps;
  const click = (action: string, chat = 777) =>
    handleBaleUpdate(deps, {
      update_id: 5,
      callback_query: {
        id: "q",
        from: { id: 777 },
        message: { message_id: 3, chat: { id: chat } },
        data: "watch:" + action + ":" + p.id,
      },
    });
  await click("approve", 111);
  expect(await readWatches(ctx())).toHaveLength(0);
  await handleBaleUpdate(deps, {
    update_id: 4,
    message: { message_id: 1, from: { id: 777 }, chat: { id: 777 }, text: "/proposals" },
  });
  expect(JSON.stringify(sendMessage.mock.calls)).toContain("watch:view:" + p.id);
  await click("view");
  expect(JSON.stringify(sendMessage.mock.calls)).toContain("4500");
  await click("approve");
  await click("approve");
  const watches = await readWatches(ctx());
  expect(watches).toHaveLength(1);
  const w = watches[0];
  const start = Date.parse(w.start + "T12:00:00Z");
  const now = new Date(start + 86400000);
  const candles = [4400, 4540, 4600].map((price, i, prices) => ({
    date: tehranDate(new Date(start + (i - 1) * 86400000)),
    price,
    yesterday: prices[i - 1] ?? price,
    volume: 100,
  }));
  await scanWatches(db, async () => candles, now);
  await scanWatches(db, async () => candles, now);
  expect(await db.select().from(supportEvent)).toHaveLength(1);
  await recordOpinion(ctx(), w.id, "در انتظار تأیید", "حجم روزانه");
  await expect(recordOpinion(ctx("b"), w.id, "x", "")).rejects.toThrow("در دسترس نیست");
  const analyze = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue("تحلیل بازبینی شد");
  await reviewEvents(db, analyze, now);
  sendMessage.mockClear();
  await Promise.all([dispatchWatches(db, { sendMessage }, now), dispatchWatches(db, { sendMessage }, now)]);
  expect(sendMessage).toHaveBeenCalledOnce();
  expect(sendMessage.mock.calls[0][0].text).toContain(candles[1].date);
  const retry = new Date(+now + 180000);
  await Promise.all([reviewEvents(db, analyze, retry), reviewEvents(db, analyze, retry)]);
  const [again] = await readWatches(ctx());
  expect(again.journal.map((n) => n.revision)).toEqual([3, 2, 1]);
  expect(again.latest?.trigger?.entry).toBe("active");
  expect(again.explanation).toContain("ارسال با رسید");
  expect(again.events[0].receipt).toBe("55");
  expect(await db.select().from(ledgerEntry)).toHaveLength(0);
}, 60000);

it("parses تومان and Persian digits, scopes decisions, rejects stale and expired actions, applies once", async () => {
  const { db } = test;
  await expect(proposeFromChat(ctx(), sources, { ...draft, unit: undefined })).rejects.toThrow("ریال یا تومان");
  await expect(proposeFromChat(ctx("viewer"), sources, draft)).rejects.toThrow("اجازهٔ مدیریت");
  const { watchProposalId: id, summary } = await proposeFromChat(ctx(), sources, draft);
  expect(summary).toContain("4500");
  expect(await decideWatch(ctx("b"), id, "approve")).toBe("unavailable");
  expect(await pendingWatches(ctx("b"))).toHaveLength(0);
  const results = await Promise.all([decideWatch(ctx(), id, "approve"), decideWatch(ctx(), id, "approve")]);
  expect(results.toSorted()).toEqual(["applied", "unavailable"]);
  const [p] = await db.select().from(watchProposal).where(eq(watchProposal.id, id));
  const target = p.appliedWatch!;
  const request = (action: "resume" | "pause" | "cancel") => proposeWatch(ctx(), { target, action, reason: "بازبینی" });
  const pause = await request("pause"),
    obsolete = await request("cancel");
  expect(await decideWatch(ctx(), pause.watchProposalId, "approve")).toBe("applied");
  const resume = await request("resume");
  expect(await decideWatch(ctx(), resume.watchProposalId, "approve")).toBe("applied");
  expect(await decideWatch(ctx(), obsolete.watchProposalId, "approve")).toBe("stale");
  const reject = await request("pause");
  const form = new FormData();
  form.set("proposal", reject.watchProposalId);
  form.set("decision", "reject");
  expect(await reviewWatchProposal("", form)).toContain("رد شد");
  const expired = await request("pause");
  expect(await decideWatch(ctx(), expired.watchProposalId, "approve", new Date(expired.expiresAt))).toBe("expired");
  const cancel = await request("cancel");
  expect(await decideWatch(ctx(), cancel.watchProposalId, "approve")).toBe("applied");
  expect((await db.select().from(supportWatch).where(eq(supportWatch.id, target)))[0].lifecycle).toBe("archived");
});
it("processes committed candles once without loading a second feed, and handles unlink before delivery", async () => {
  const { db } = test;
  const now = new Date("2026-11-11T12:00Z");
  const p = await proposeFromChat(ctx("b"), sources, { ...draft, supports: ["۴۱۰"] });
  await decideWatch(ctx("b"), p.watchProposalId, "approve");
  await db.update(supportWatch).set({ start: "2026-11-01" }).where(eq(supportWatch.memberId, "b"));
  await syncBars(db, "123", now, {
    history: async () => JSON.stringify(daily),
    capital: async () => "{}",
    dividends: async () => "{}",
  });
  await scanWatches(db, undefined, now, true, false, true);
  await scanWatches(db, undefined, now, true, false, true);
  const [w] = await readWatches(ctx("b"));
  expect(w.latest?.price).toBe(4950);
  expect(w.events.length).toBeGreaterThan(0);
  const sendMessage = vi.fn<() => Promise<{ message_id: number }>>();
  await dispatchWatches(db, { sendMessage }, now);
  expect(sendMessage).not.toHaveBeenCalled();
  expect((await readWatches(ctx("b")))[0].events[0].status).toBe("unlinked");
}, 60000);
