import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { eq } from "drizzle-orm";
import { createConversation, saveMessages } from "@/lib/chat/conversations";
import { expireChannelContent } from "./retention";
import { channelCitation, channelItem, instrument, member, organization, user } from "@/db/schema";
import { createLinkCode } from "@/lib/bale/link";
import type { MarketSources } from "@/lib/market/sources";
import { createAccount, createBroker, createHolder, recordOpeningBalance } from "@/lib/portfolio/service";
import { getProposal } from "@/lib/proposals/service";
import { createTestDb } from "@/test/db";

import {
  applySignalToBranch,
  bindInboxChannelByCode,
  channelsDashboard,
  checkSignalTargetsAndStops,
  forkBranchFromMain,
  ingestChannelItem,
  listActiveChannelItems,
  mergeSignalToMainProposal,
  updateContextCursor,
} from "./service";

const FOLAD = "46348559193224090";
const SHABANDAR = "778253364357513";

const sources = {
  tsetmc: {
    search: async (query: string) =>
      ({
        فولاد: [{ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse" }],
        شبندر: [{ insCode: SHABANDAR, symbol: "شبندر", name: "پالایش بندرعباس", market: "tse" }],
      })[query] ?? [],
    quote: async (insCode: string) => ({
      tradeDate: "2026-11-15",
      closeRial: insCode === FOLAD ? 6_000n : 10_000n,
      lastRial: 6_000n,
      yesterdayRial: 5_800n,
    }),
    info: async (insCode: string) => ({
      insCode,
      symbol: insCode === FOLAD ? "فولاد" : "شبندر",
      name: insCode === FOLAD ? "فولاد مبارکه" : "پالایش بندرعباس",
      isin: null,
      market: "tse",
      kind: "stock",
      boardCode: null,
      sectorName: insCode === FOLAD ? "فلزات اساسی" : "نفتی",
      strikeRial: null,
      expiresOn: null,
      contractSize: null,
    }),
    indexHistory: async () => [{ tradeDate: "2026-11-15", value: "8400000" }],
    history: async () => [],
  },
  nobitex: { usdtRial: async () => 2_700_000n },
} as unknown as MarketSources;

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });
let accountId: string;

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
  await ctx.db.insert(member).values({ id: "m1", organizationId: "org", userId: "u1", role: "owner", createdAt: new Date() });
  await ctx.db.insert(instrument).values([
    { insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse", kind: "stock" },
    { insCode: SHABANDAR, symbol: "شبندر", name: "پالایش بندرعباس", market: "tse", kind: "stock" },
  ]);
  const holder = await createHolder(ws(), "خودم");
  const broker = await createBroker(ws(), "مفید");
  accountId = (await createAccount(ws(), { holderId: holder.id, brokerId: broker.id })).id;
  // Main portfolio: 50M cash + 10,000 FOLAD @ 5,000 (= 50M cost, 60M current value) => 110M net worth
  await recordOpeningBalance(ws(), {
    accountId,
    date: "2026-11-10",
    cashRial: 50_000_000n,
    positions: [{ insCode: FOLAD, quantity: 10_000n, avgPriceRial: 5_000n }],
  });
}, 60_000);
afterAll(() => ctx.close());

it("expires media by type, retries failed deletes and keeps younger files", async () => {
  const now = new Date();
  const files = [["image/png", 9], ["audio/ogg", 5], ["video/mp4", 2], ["application/pdf", 19]] as const;
  const rows = await ctx.db.insert(channelItem).values(files.map(([mediaType, days]) => ({
    organizationId: "org", dedupeKey: mediaType, mediaType, mediaFileKey: "org/" + mediaType,
    summary: "test", createdAt: new Date(now.getTime() - days * 86400000),
  }))).returning();
  const removed: string[] = [];
  await expect(expireChannelContent(ctx.db, now, async key => {
    if (key === "org/audio/ogg") throw new Error("offline");
    removed.push(key);
  })).rejects.toThrow("cleanup failed");
  expect(removed).toEqual(["org/video/mp4"]);
  await expireChannelContent(ctx.db, now, async key => { removed.push(key); });
  expect(removed).toEqual(["org/video/mp4", "org/audio/ogg"]);
  for (const row of rows) await ctx.db.delete(channelItem).where(eq(channelItem.id, row.id));
});

it("keeps cited evidence after media expiry and only protects validated sources", async () => {
  const now = new Date();
  const [used, unused] = await ctx.db.insert(channelItem).values(["used", "unused"].map(key => ({
    organizationId: "org", dedupeKey: key, rawText: "original", summary: "summary",
    mediaType: "image/png", mediaFileKey: "org/" + key, createdAt: new Date(now.getTime() - 130 * 86400000),
  }))).returning();
  const chat = await createConversation(ws(), "web");
  await saveMessages(ws(), chat.id, [{
    id: "citing-answer", role: "assistant", parts: [
      { type: "tool-channel_feed", state: "output-available", input: {}, toolCallId: "feed",
        output: { items: [{ id: used.id, source: "channel" }] } },
      { type: "text", text: `[منبع](/channels/posts/${used.id}) [fake](/channels/posts/${unused.id})` },
    ],
  }]);
  const refs = await ctx.db.select().from(channelCitation);
  expect(refs.map(ref => ref.itemId)).toEqual([used.id]);
  const removed: string[] = [];
  await expireChannelContent(ctx.db, now, async key => { removed.push(key); });
  expect(removed.toSorted()).toEqual(["org/unused", "org/used"]);
  const load = async (id: string) => (await ctx.db.select().from(channelItem).where(eq(channelItem.id, id)))[0];
  expect(await load(used.id)).toMatchObject({ rawText: "original", summary: "summary", mediaFileKey: null });
  expect(await load(unused.id)).toMatchObject({ rawText: "", summary: "", mediaFileKey: null });
  await ctx.db.delete(channelItem).where(eq(channelItem.id, used.id));
  await ctx.db.delete(channelItem).where(eq(channelItem.id, unused.id));
});

describe("Bale inbox binding, deduplicated ingestion, and context cursor", () => {
  it("binds a private Bale inbox channel with a one-time code, deduplicates forwards, detects portfolio overlap, and honors /cut", async () => {
    const { code } = await createLinkCode(ws());
    const bound = await bindInboxChannelByCode(ctx.db, {
      code,
      baleChatId: "-100123456",
      title: "اینباکس تحلیلی من",
    });
    expect(bound).toMatchObject({ organizationId: "org", baleChatId: "-100123456" });

    const t1 = new Date("2026-11-15T06:00:00Z");
    const first = await ingestChannelItem(ws(), sources, {
      dedupeKey: "bale_fwd:999:1",
      source: { externalKey: "bale_chat:999", name: "کانال تحلیل", origin: "bale_channel", username: "tahlil" },
      kind: "signal_buy",
      symbols: ["فولاد"],
      primarySymbol: "فولاد",
      summary: "سیگنال خرید فولاد با هدف ۷۰۰۰",
      rawText: "فولاد بخرید هدف ۷۰۰۰",
      entryPriceRial: 5_500n,
      targetPriceRial: 7_000n,
      stopLossRial: 5_000n,
      publishedAt: t1,
    });
    expect(first.duplicate).toBe(false);
    expect(first.overlappingHoldings).toEqual(["فولاد"]);

    // Duplicate forward is ignored cleanly
    const dup = await ingestChannelItem(ws(), sources, {
      dedupeKey: "bale_fwd:999:1",
      source: { externalKey: "bale_chat:999", name: "کانال تحلیل", origin: "bale_channel", username: "tahlil" },
      kind: "signal_buy",
      symbols: ["فولاد"],
      primarySymbol: "فولاد",
      summary: "تکراری",
      rawText: "تکراری",
      publishedAt: t1,
    });
    expect(dup.duplicate).toBe(true);

    // Put a /cut cursor after t1 -> earlier item disappears from active context, new item after cut appears!
    await updateContextCursor(ws(), { mode: "since", cutAt: new Date("2026-11-15T07:00:00Z") });
    expect(await listActiveChannelItems(ws(), new Date("2026-11-15T08:00:00Z"))).toHaveLength(0);

    await ingestChannelItem(ws(), sources, {
      dedupeKey: "bale_fwd:999:2",
      source: { externalKey: "bale_chat:999", name: "کانال تحلیل", origin: "bale_channel", username: "tahlil" },
      kind: "signal_buy",
      symbols: ["شبندر"],
      primarySymbol: "شبندر",
      summary: "خرید شبندر در ۸۰۰۰",
      rawText: "شبندر بخرید",
      entryPriceRial: 8_000n,
      publishedAt: new Date("2026-11-15T07:30:00Z"),
    });
    const active = await listActiveChannelItems(ws(), new Date("2026-11-15T08:00:00Z"));
    expect(active).toHaveLength(1);
    expect(active[0].primarySymbol).toBe("شبندر");
  });
});

describe("Git-like shadow portfolio branches and merging to main via proposal", () => {
  it("forks main, applies a virtual signal with percent sizing, compares vs do-nothing, and merges to main as a pending proposal", async () => {
    const branch = await forkBranchFromMain(ws(), sources, {
      name: "branch-tahlil",
      description: "تست کانال تحلیل",
      allocationMode: "percent_of_equity",
      allocationValue: 20n,
    });
    expect(branch.baseCashRial).toBe(50_000_000n);

    // Apply virtual buy of شبندر @ 8,000 -> 20% of ~110M = 22M / 8,000 = 2,750 shares
    const action = await applySignalToBranch(ws(), sources, {
      branchId: branch.id,
      side: "buy",
      symbol: "شبندر",
      priceRial: 8_000n,
      occurredOn: "2026-11-15",
    });
    expect(action.quantity).toBeGreaterThan(2_000n);

    // Current شبندر close is 10,000 (+25% over 8,000!) -> branch should beat do-nothing
    const dash = await channelsDashboard(ws(), sources, new Date("2026-11-15T09:00:00Z"));
    const evaluated = dash.branches.find((b) => b.id === branch.id);
    expect(evaluated?.evaluation.alphaVsDoNothingPercent).toBeGreaterThan(3);

    // Merge/cherry-pick to main creates a pending trade_import proposal (ADR 0002), never mutating ledger directly
    const proposal = await mergeSignalToMainProposal(ws(), sources, {
      accountId,
      branchActionId: action.id,
      side: "buy",
      symbol: "شبندر",
      quantity: 1_000n,
      priceRial: 8_100n,
      date: "2026-11-15",
    });
    const loaded = await getProposal(ws(), proposal.id);
    expect(loaded.kind).toBe("trade_import");
    expect(loaded.status).toBe("pending");
  });

  it("does not trigger target/stop before post-signal close or while a pullback entry is waiting_entry", async () => {
    const pubAfterClose = new Date("2026-11-15T13:30:00Z"); // 17:00 Tehran (after 12:30 close)
    const pullback = await ingestChannelItem(ws(), sources, {
      dedupeKey: "bale_fwd:888:pullback",
      source: { externalKey: "bale_chat:888", name: "کانال شرطی", origin: "bale_channel", username: "sharti" },
      kind: "signal_buy",
      symbols: ["فولاد"],
      primarySymbol: "فولاد",
      summary: "خرید پولبک فولاد روی ۴۵۰۰",
      rawText: "فولاد روی ۴۵۰۰ بخر",
      entryPriceRial: 4_500n,
      targetPriceRial: 5_800n, // already below current close 6,000!
      publishedAt: pubAfterClose,
    });

    // Same day after close: must NOT trigger hit_target!
    const sameDayHits = await checkSignalTargetsAndStops(ctx.db, sources, new Date("2026-11-15T14:00:00Z"));
    expect(sameDayHits.find((h) => h.sourceName === "کانال شرطی")).toBeUndefined();

    // Next day when FOLAD stays at 6,200 (never pulled back to 4,500): STILL must NOT trigger hit_target!
    const nextDaySources = {
      ...sources,
      tsetmc: {
        ...sources.tsetmc,
        quote: async () => ({
          tradeDate: "2026-11-16",
          closeRial: 6_200n,
          lastRial: 6_150n,
          yesterdayRial: 6_000n,
        }),
      },
    } as unknown as MarketSources;
    const nextDayHits = await checkSignalTargetsAndStops(ctx.db, nextDaySources, new Date("2026-11-16T10:00:00Z"));
    expect(nextDayHits.find((h) => h.sourceName === "کانال شرطی")).toBeUndefined();

    // Clean up test item
    await ctx.db.delete(channelItem).where(eq(channelItem.id, pullback.item.id));
  });
});
