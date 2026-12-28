import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { instrument, organization } from "@/db/schema";
import { ingestChannelItem } from "@/lib/channels/service";
import { createPersonalRule } from "@/lib/journal/service";
import type { MarketSources } from "@/lib/market/sources";
import { upsertSkill } from "@/lib/skills/service";
import { createAccount, createBroker, createHolder, recordCashMove, recordOpeningBalance, recordTrade } from "@/lib/portfolio/service";
import { approveProposal } from "@/lib/proposals/service";
import { createTestDb } from "@/test/db";

import { buildTools } from "./tools";

const FOLAD = "46348559193224090";
const sources = {
  tsetmc: {
    search: async (query: string) =>
      query === "فولاد" ? [{ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse" }] : [],
    quote: async () => ({ tradeDate: "2026-11-11", closeRial: 5000n, lastRial: 5000n, yesterdayRial: 4900n }),
    indexHistory: async () => [{ tradeDate: "2026-11-11", value: "8400000" }],
    history: async () => [],
  },
  nobitex: { usdtRial: async () => 2_700_000n },
} as unknown as MarketSources;

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: null });
type Executable = { execute?: (input: never, options: never) => unknown };
const run = (t: Executable, input: object) =>
  (t.execute as unknown as (input: object, options: object) => Promise<Record<string, unknown>>)(input, { toolCallId: "t", messages: [] });
let accountId: string;

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(instrument).values({ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse", kind: "stock" });
  const holder = await createHolder(ws(), "خودم");
  accountId = (await createAccount(ws(), { holderId: holder.id, brokerId: (await createBroker(ws(), "مفید")).id })).id;
  await recordOpeningBalance(ws(), { accountId, date: "2026-11-10", cashRial: 1_000_000n, positions: [{ insCode: FOLAD, quantity: 1000n, avgPriceRial: 4000n }] });
}, 60_000);
afterAll(() => ctx.close());

describe("assistant tools", () => {
  it("reports the portfolio from the database, with rial amounts as exact strings", async () => {
    const tools = buildTools(ws(), sources);
    const result = await run(tools.portfolio_overview, {});
    expect(result).toMatchObject({
      scope: "همه‌ی حساب‌ها",
      cashRial: "1000000",
      holdings: [{ symbol: "فولاد", quantity: "1000", avgPriceRial: "4000", closeRial: "5000", weightPercent: 100 }],
    });
  });

  it("says when a named portfolio does not exist instead of guessing", async () => {
    const result = await run(buildTools(ws(), sources).portfolio_overview, { portfolioName: "ناموجود" });
    expect(result).toMatchObject({ error: expect.stringContaining("ناموجود") });
  });

  it("will not import a file stored under another workspace", async () => {
    const result = await run(buildTools(ws(), sources).import_portfolio_file, { accountId, fileKey: "other-org/2026/11/x.xlsx" });
    expect(result).toEqual({ error: "این فایل متعلق به این فضای کاری نیست." });
  });

  it("hides the market lookups until the assistant searches for them", () => {
    const tools = buildTools(ws(), sources);
    expect(tools.instrument_quote.deferLoading).toBe(true);
    expect(tools.portfolio_overview.deferLoading).toBeUndefined();
  });

  it("creates a pending trade proposal without touching the ledger", async () => {
    const tools = buildTools(ws(), sources);
    const created = await run(tools.propose_trades, {
      accountId,
      trades: [{ symbol: "فولاد", side: "buy", quantity: 500, priceRial: 5100, date: "2026-11-12" }],
    });
    expect(created).toMatchObject({
      proposalId: expect.any(String),
      link: expect.stringMatching(/^\/proposals\//),
      duplicateWarnings: [],
    });
    const list = await run(tools.list_proposals, {});
    expect(list.proposals).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: "pending", link: created.link })]),
    );

    // Proposing the same trade again warns that a matching pending proposal already exists.
    const dup = await run(tools.propose_trades, {
      accountId,
      trades: [{ symbol: "فولاد", side: "buy", quantity: 500, priceRial: 5100, date: "2026-11-12" }],
    });
    expect(dup.duplicateWarnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ symbol: "فولاد", warning: expect.stringContaining("تکراری") })]),
    );
  });

  it("rejects propose_trades for an unknown account", async () => {
    const tools = buildTools(ws(), sources);
    const result = await run(tools.propose_trades, {
      accountId: "00000000-0000-0000-0000-000000000000",
      trades: [{ symbol: "فولاد", side: "buy", quantity: 100, priceRial: 5000 }],
    });
    expect(result).toEqual({ error: "این حساب پیدا نشد." });
  });

  it("checks personal rules before a trade and journals a decision", async () => {
    await createPersonalRule(ws(), {
      kind: "max_position_weight_pct",
      title: "سقف ۲۰٪ تک‌سهم",
      severity: "hard",
      params: { maxPercent: 20 },
    });
    const tools = buildTools(ws(), sources);
    const check = await run(tools.check_trade_rules, {
      symbol: "فولاد",
      side: "buy",
      quantity: 500,
      priceRial: 5000,
      stopLossRial: 4500,
      targetPriceRial: 6000,
    });
    expect(check.plannedRiskReward).toBe(2);
    expect(check.evaluations).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "max_position_weight_pct", status: "fail" })]),
    );

    const saved = await run(tools.create_journal_entry, {
      symbol: "فولاد",
      action: "buy",
      thesis: "شکست مقاومت ۵۰۰۰ با حجم بالا",
      invalidation: "برگشت زیر ۴۵۰۰",
      entryPriceRial: 5000,
      stopLossRial: 4500,
      targetPriceRial: 6000,
      confidence: 4,
      emotionalState: "calm",
    });
    expect(saved).toMatchObject({ id: expect.any(String), plannedRiskReward: 2 });

    const listed = await run(tools.list_journal_entries, {});
    expect(listed.summary).toMatchObject({ total: 1 });
  });

  it("saves explicit memories immediately and keeps AI suggestions pending until confirmed", async () => {
    const tools = buildTools(ws(), sources);
    const explicit = await run(tools.save_memory, {
      content: "هیچ‌وقت روی صف خرید روز سوم وارد نمی‌شوم.",
      category: "strategy",
    });
    expect(explicit).toMatchObject({ status: "active" });

    const suggested = await run(tools.suggest_memory, {
      content: "بیشتر روی صندوق‌های طلا و فلزات تمرکز دارد.",
      category: "preference",
      reason: "بر اساس پرسش‌های کاربر",
    });
    expect(suggested).toMatchObject({ status: "pending", memoryId: expect.any(String) });

    const confirmed = await run(tools.confirm_memory, {
      memoryId: suggested.memoryId,
      decision: "approve",
    });
    expect(confirmed).toMatchObject({ status: "active" });

    const all = await run(tools.list_memories, {});
    expect(all.active).toHaveLength(2);
    expect(all.pending).toHaveLength(0);

    await run(tools.forget_memory, { memoryId: suggested.memoryId });
    expect((await run(tools.list_memories, {})).active).toHaveLength(1);
  });

  it("proposes cash moves with tags/notes and summarizes tagged ledger history", async () => {
    const tools = buildTools(ws(), sources);
    const proposed = await run(tools.propose_cash_moves, {
      accountId,
      moves: [{ kind: "deposit", amountRial: 1_020_000_000, date: "2026-11-12", strategyTags: ["رهن-مغازه"], note: "پول رهن مغازه" }],
    });
    expect(proposed).toMatchObject({
      proposalId: expect.any(String),
      link: expect.stringMatching(/^\/proposals\//),
    });

    const missing = await run(tools.propose_cash_moves, {
      accountId: "00000000-0000-0000-0000-000000000000",
      moves: [{ kind: "deposit", amountRial: 100_000 }],
    });
    expect(missing).toEqual({ error: "این حساب پیدا نشد." });

    await recordCashMove(ws(), {
      accountId,
      kind: "deposit",
      date: "2026-11-12",
      amountRial: 1_020_000_000n,
      strategyTags: ["رهن-مغازه"],
      note: "پول رهن مغازه",
    });
    await recordTrade(ws(), {
      accountId,
      side: "buy",
      insCode: FOLAD,
      date: "2026-11-12",
      quantity: 40_000n,
      priceRial: 5_000n,
      feeRial: 742_400n,
      strategyTags: ["رهن-مغازه"],
      note: "خرید از پول رهن مغازه",
    });

    const tagged = await run(tools.list_ledger_entries, { tag: "رهن-مغازه" });
    expect(tagged).toMatchObject({
      totalMatched: 2,
      summary: {
        depositsRial: "1020000000",
        buysTotalRial: "200742400",
        netCashRemainingRial: "819257600",
        holdingsMarketValueRial: "200000000",
        totalEstimatedValueRial: "1019257600",
        unpricedSymbols: [],
      },
      positions: [
        {
          symbol: "فولاد",
          boughtQuantity: "40000",
          soldQuantity: "0",
          netQuantity: "40000",
          totalBuyCostRial: "200742400",
          latestCloseRial: "5000",
          estimatedMarketValueRial: "200000000",
          estimatedPnlRial: "-742400",
        },
      ],
    });

    const searched = await run(tools.list_ledger_entries, { search: "رهن مغازه" });
    expect(searched.totalMatched).toBe(2);
  });

  it("loads inline workspace skills via load_skill and marks codal_search deferred", async () => {
    await upsertSkill(ws(), {
      name: "quick-codal",
      description: "چک سریع کدال",
      body: "اول codal_search را صدا بزن.",
      allowedTools: ["codal_search"],
      contextMode: "inline",
    });
    const tools = buildTools(ws(), sources);
    expect(tools.codal_search.deferLoading).toBe(true);
    const loaded = await run(tools.load_skill, { name: "quick-codal" });
    expect(loaded).toMatchObject({
      name: "quick-codal",
      contextMode: "inline",
      instructions: "اول codal_search را صدا بزن.",
    });
  });

  it("exposes attachment flags in channel_feed and reads full post text + PDF attachment via read_channel_post", async () => {
    const ingested = await ingestChannelItem(ws(), sources, {
      dedupeKey: "tg:-1001:29",
      source: { externalKey: "tg:-1001", name: "سبدگردان شمس", origin: "telegram_copy", username: "shamspmco" },
      kind: "analysis",
      symbols: ["بکهنوج", "ونیرو"],
      primarySymbol: "بکهنوج",
      summary: "بررسی مصوبه هیئت وزیران درباره نیروگاه‌ها",
      rawText: "متن کامل کپشن پست درباره ماده ۲ و ۳ مصوبه",
      mediaFileKey: "org/2026/12/attachment-621.pdf",
      mediaType: "application/pdf",
      publishedAt: new Date(),
    });

    const readFile = vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array([37, 80, 68, 70]));
    const readAttachment = vi.fn<() => Promise<string>>(
      async () => "ماده ۲: تسویه بدهی ارزی نیروگاه‌های سیکل ترکیبی با بازپرداخت ۷۰ درصد درآمد.",
    );
    const tools = buildTools(ws(), sources, {}, { readFile, readAttachment });

    expect(tools.channel_feed.deferLoading).toBeUndefined();
    expect(tools.read_channel_post.deferLoading).toBeUndefined();

    const feed = await run(tools.channel_feed, {});
    expect(feed.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: ingested.item.id,
          hasAttachment: true,
          attachmentType: "application/pdf",
          attachmentExpired: false,
          hasRawText: true,
        }),
      ]),
    );

    const detail = await run(tools.read_channel_post, { question: "جزئیات ماده ۲ چیست؟" });
    expect(readFile).toHaveBeenCalledWith("org/2026/12/attachment-621.pdf");
    expect(readAttachment).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaType: "application/pdf",
        fileName: "attachment-621.pdf",
        question: "جزئیات ماده ۲ چیست؟",
      }),
    );
    expect(detail).toMatchObject({
      id: ingested.item.id,
      source: "سبدگردان شمس",
      rawText: "متن کامل کپشن پست درباره ماده ۲ و ۳ مصوبه",
      hasAttachment: true,
      attachmentType: "application/pdf",
      attachmentContent: expect.stringContaining("ماده ۲"),
      attachmentNote: null,
    });

    const expired = await ingestChannelItem(ws(), sources, {
      dedupeKey: "tg:-1001:30",
      source: { externalKey: "tg:-1001", name: "سبدگردان شمس", origin: "telegram_copy", username: "shamspmco" },
      kind: "news",
      symbols: ["فولاد"],
      primarySymbol: "فولاد",
      summary: "خبر دارای پیوست منقضی‌شده",
      rawText: "متن خبر",
      mediaFileKey: null,
      mediaType: "application/pdf",
      publishedAt: new Date(Date.now() - 60_000),
    });
    const expiredDetail = await run(tools.read_channel_post, { postId: expired.item.id });
    expect(expiredDetail).toMatchObject({
      id: expired.item.id,
      hasAttachment: false,
      attachmentExpired: true,
      attachmentContent: null,
      attachmentNote: expect.stringContaining("مهلت نگهداری"),
    });

    // Can also find a post from an earlier day (outside today's cursor window) by symbol
    const yesterdayPost = await ingestChannelItem(ws(), sources, {
      dedupeKey: "tg:-1001:15",
      source: { externalKey: "tg:-1001", name: "سبدگردان شمس", origin: "telegram_copy", username: "shamspmco" },
      kind: "analysis",
      symbols: ["ثمسکن", "وساخت"],
      primarySymbol: "ثمسکن",
      summary: "تحلیل P/NAV گروه ساختمانی",
      rawText: "متن کامل تحلیل ثمسکن با نسبت P/NAV پایین و اثر مثبت بر ارزندگی",
      publishedAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
    });
    const bySymbol = await run(tools.read_channel_post, { symbol: "ثمسکن" });
    expect(bySymbol).toMatchObject({
      id: yesterdayPost.item.id,
      primarySymbol: "ثمسکن",
      rawText: expect.stringContaining("اثر مثبت"),
    });
  });

  it("finds an analyst voice post by source and mediaKind even after newer posts, and caches its transcript", async () => {
    const voicePost = await ingestChannelItem(ws(), sources, {
      dedupeKey: "tg:-100555:10",
      source: { externalKey: "tg:-100555", name: "Eco finance|موسوی|", origin: "telegram_copy", username: "ecomousavi" },
      kind: "analysis",
      symbols: ["دجابر", "دالبر", "فملی"],
      primarySymbol: "دجابر",
      summary: "بررسی بنیادی ۱۰ نماد برتر واچ‌لیست",
      rawText: "۱۰ نماد بنیادی و برتر بازار: دجابر، دالبر، فملی",
      mediaFileKey: "org/2026/12/mousavi-voice.ogg",
      mediaType: "audio/ogg",
      publishedAt: new Date(Date.now() - 120_000),
    });

    // Newer image post from the exact same analyst
    await ingestChannelItem(ws(), sources, {
      dedupeKey: "tg:-100555:11",
      source: { externalKey: "tg:-100555", name: "Eco finance|موسوی|", origin: "telegram_copy", username: "ecomousavi" },
      kind: "analysis",
      symbols: ["کالا"],
      primarySymbol: "کالا",
      summary: "تحلیل نمودار کالا",
      rawText: "نمودار کالا",
      mediaFileKey: "org/2026/12/mousavi-chart.jpg",
      mediaType: "image/jpeg",
      publishedAt: new Date(Date.now() - 60_000),
    });

    const readFile = vi.fn<() => Promise<Uint8Array>>(async () => new Uint8Array([79, 103, 103, 83]));
    const readAttachment = vi.fn<() => Promise<string>>(
      async () => "در این ویس درباره دجابر، دالبر و دبالک صحبت شده است.",
    );
    const tools = buildTools(ws(), sources, {}, { readFile, readAttachment });

    // channel_feed filters by source + mediaKind: "audio"
    const filteredFeed = await run(tools.channel_feed, { source: "موسوی", mediaKind: "audio" });
    expect(filteredFeed.items).toHaveLength(1);
    expect(filteredFeed.items).toEqual([
      expect.objectContaining({
        id: voicePost.item.id,
        source: "Eco finance|موسوی|",
        attachmentType: "audio/ogg",
      }),
    ]);

    // First read_channel_post transcribes audio on demand and caches transcript onto rawText
    const firstRead = await run(tools.read_channel_post, { source: "موسوی", mediaKind: "audio" });
    expect(firstRead).toMatchObject({
      id: voicePost.item.id,
      attachmentContent: "در این ویس درباره دجابر، دالبر و دبالک صحبت شده است.",
      rawText: expect.stringContaining("[متن پیوست صوتی]:"),
    });
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readAttachment).toHaveBeenCalledTimes(1);

    // Second read_channel_post uses the cached transcript directly without re-reading storage or re-transcribing
    const secondRead = await run(tools.read_channel_post, { postId: voicePost.item.id });
    expect(secondRead).toMatchObject({
      id: voicePost.item.id,
      attachmentContent: "در این ویس درباره دجابر، دالبر و دبالک صحبت شده است.",
    });
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readAttachment).toHaveBeenCalledTimes(1);
  });

  it("blocks capital source over-allocation with split-to-fit and cover options, then applies clean split", async () => {
    const holder = await createHolder(ws(), "تست-منبع");
    const broker = await createBroker(ws(), "آگاه-تست");
    const capAcc = (await createAccount(ws(), { holderId: holder.id, brokerId: broker.id })).id;

    const dep = await recordCashMove(ws(), {
      accountId: capAcc,
      kind: "deposit",
      date: "2026-12-16",
      amountRial: 10_000_000n,
      note: "رهن مغازه",
    });
    const buy1 = await recordTrade(ws(), {
      accountId: capAcc,
      side: "buy",
      insCode: FOLAD,
      date: "2026-12-16",
      quantity: 1000n,
      priceRial: 6000n,
      feeRial: 0n,
    });
    const buy2 = await recordTrade(ws(), {
      accountId: capAcc,
      side: "buy",
      insCode: FOLAD,
      date: "2026-12-20",
      quantity: 1000n,
      priceRial: 5000n,
      feeRial: 0n,
    });

    const tools = buildTools(ws(), sources);
    // Total buys = 11M > 10M deposit -> must block and offer split (800 shares of buy2 = 4M exact!)
    const blocked = await run(tools.allocate_capital_source, {
      accountId: capAcc,
      sourceName: "رهن مغازه",
      kind: "goal",
      entries: [{ ledgerEntryId: dep.id }, { ledgerEntryId: buy1.id }, { ledgerEntryId: buy2.id }],
    });
    expect(blocked).toMatchObject({
      applied: false,
      blocked: true,
      reason: "insufficient_source_cash",
      deficitRial: "1000000",
    });
    expect(blocked.splitSuggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entryId: buy2.id,
          fitQuantity: "800",
          remainderQuantity: "200",
          remainingDustRial: "0",
        }),
      ]),
    );

    // Apply the suggested split: 800 shares of buy2 on رهن مغازه (200 remain unallocated) -> 0 rial dust!
    const applied = await run(tools.allocate_capital_source, {
      accountId: capAcc,
      sourceName: "رهن مغازه",
      kind: "goal",
      entries: [
        { ledgerEntryId: dep.id },
        { ledgerEntryId: buy1.id },
        { ledgerEntryId: buy2.id, quantity: 800 },
      ],
    });
    expect(applied).toMatchObject({
      applied: true,
      sourceName: "رهن مغازه",
      afterCashRial: "0",
    });
  });

  it("flags missing holdings on sells and supports incremental pre-existing holdings via propose_opening_positions", async () => {
    const MOJ = "9988776655";
    await ctx.db.insert(instrument).values({ insCode: MOJ, symbol: "موج", name: "صندوق اهرمی موج", market: "ifb", kind: "etf_equity" });
    const customSources = {
      ...sources,
      tsetmc: {
        ...sources.tsetmc,
        search: async (query: string) =>
          query === "موج"
            ? [{ insCode: MOJ, symbol: "موج", name: "صندوق اهرمی موج", market: "ifb" }]
            : sources.tsetmc.search(query),
        info: async (insCode: string) => ({
          insCode,
          symbol: insCode === MOJ ? "موج" : "فولاد",
          name: insCode === MOJ ? "صندوق اهرمی موج" : "فولاد مبارکه",
          isin: null,
          market: insCode === MOJ ? "ifb" : "tse",
          kind: insCode === MOJ ? "etf_equity" : "stock",
          boardCode: null,
          sectorName: null,
          strikeRial: null,
          expiresOn: null,
          contractSize: null,
        }),
      },
    } as unknown as MarketSources;

    const tools = buildTools(ws(), customSources);
    // Selling موج when not in ledger must return missingHoldings warning!
    const sellAttempt = await run(tools.propose_trades, {
      accountId,
      trades: [{ symbol: "موج", side: "sell", quantity: 1500, priceRial: 181505, date: "2026-12-26" }],
    });
    expect(sellAttempt.missingHoldings).toEqual([
      expect.objectContaining({
        symbol: "موج",
        heldQuantity: "0",
        requiredQuantity: "1500",
        shortfallQuantity: "1500",
      }),
    ]);

    // Add pre-existing موج incrementally even though accountId already has an opening balance!
    const openProp = await run(tools.propose_opening_positions, {
      accountId,
      date: "2026-12-25",
      positions: [{ symbol: "موج", quantity: 5000, avgPriceRial: 73189 }],
    });
    expect(openProp).toMatchObject({
      proposalId: expect.any(String),
      incremental: true,
    });
    await approveProposal(ws(), customSources, openProp.proposalId as string);

    // Now proposing the sell of موج has ZERO missingHoldings!
    const sellReady = await run(tools.propose_trades, {
      accountId,
      trades: [{ symbol: "موج", side: "sell", quantity: 1500, priceRial: 181505, date: "2026-12-26" }],
    });
    expect(sellReady.missingHoldings).toEqual([]);
  });
});
