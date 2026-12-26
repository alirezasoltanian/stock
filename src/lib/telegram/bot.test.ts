import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { channelItem, instrument, member, organization, signalSource, user } from "@/db/schema";
import type { BaleClient, BaleInlineKeyboard } from "@/lib/bale/client";
import { createLinkCode, redeemLinkCode } from "@/lib/bale/link";
import { bindInboxChannelByCode, forkBranchFromMain, ingestChannelItem, listInboxChannels } from "@/lib/channels/service";
import type { MarketSources } from "@/lib/market/sources";
import { createAccount, createBroker, createHolder, recordOpeningBalance } from "@/lib/portfolio/service";
import { createTestDb } from "@/test/db";

import { extractTelegramOrigin, handleTelegramUpdate, type TelegramHandlerDeps } from "./bot";
import { buildScopedProxyAgent, type TelegramClient } from "./client";

const FOLAD = "46348559193224090";

const sources = {
  tsetmc: {
    search: async (query: string) =>
      query === "فولاد" ? [{ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse" }] : [],
    quote: async () => ({ tradeDate: "2026-12-20", closeRial: 6_000n, lastRial: 6_000n, yesterdayRial: 5_900n }),
    info: async () => ({
      insCode: FOLAD,
      symbol: "فولاد",
      name: "فولاد مبارکه",
      isin: null,
      market: "tse",
      kind: "stock",
      boardCode: null,
      sectorName: "فلزات اساسی",
      strikeRial: null,
      expiresOn: null,
      contractSize: null,
    }),
  },
} as unknown as MarketSources;

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });

function makeMockTelegram() {
  const sent: { chatId: string; text: string; replyToMessageId?: number }[] = [];
  const client: TelegramClient = {
    getUpdates: async () => [],
    sendMessage: async (input) => {
      sent.push(input);
      return { message_id: sent.length };
    },
    downloadFile: async (fileId, hint) => ({
      bytes: new Uint8Array([9, 8, 7, 6]),
      fileName: hint?.fileName ?? `${fileId}.jpg`,
      mediaType: hint?.mediaType ?? "image/jpeg",
    }),
  };
  return { client, sent };
}

function makeMockBale() {
  const sent: { chatId: string; text: string; replyMarkup?: BaleInlineKeyboard }[] = [];
  const client: BaleClient = {
    getUpdates: async () => [],
    sendMessage: async (input) => {
      sent.push({ chatId: input.chatId, text: input.text, replyMarkup: input.replyMarkup });
      return { message_id: sent.length };
    },
    editMessageReplyMarkup: async () => {},
    answerCallbackQuery: async () => {},
    downloadFile: async () => ({ bytes: new Uint8Array(), fileName: "a", mediaType: "application/octet-stream" }),
  };
  return { client, sent };
}

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(user).values({ id: "u1", name: "owner", email: "o@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
  await ctx.db.insert(member).values({ id: "m1", organizationId: "org", userId: "u1", role: "owner", createdAt: new Date() });
  await ctx.db.insert(instrument).values({ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse", kind: "stock" });
  const holder = await createHolder(ws(), "خودم");
  const broker = await createBroker(ws(), "مفید");
  const account = await createAccount(ws(), { holderId: holder.id, brokerId: broker.id });
  await recordOpeningBalance(ws(), {
    accountId: account.id,
    date: "2026-12-10",
    cashRial: 20_000_000n,
    positions: [{ insCode: FOLAD, quantity: 1_000n, avgPriceRial: 5_000n }],
  });
  const linkCode = await createLinkCode(ws());
  await redeemLinkCode(ctx.db, { code: linkCode.code, baleUserId: "777", baleChatId: "777" });
}, 60_000);

afterAll(() => ctx.close());

describe("Telegram origin extraction and scoped proxy configuration", () => {
  it("extracts exact channel, user, hidden_user, legacy, and copy-paste @handle origins", () => {
    const fromChannel = extractTelegramOrigin({
      message_id: 50,
      chat: { id: -100999, type: "channel", title: "My Inbox" },
      forward_origin: {
        type: "channel",
        date: 1700000000,
        chat: { id: -100112233, type: "channel", title: "کانال بنیادی کار", username: "bonyadi_kar" },
        message_id: 421,
      },
      text: "فولاد در محدوده جذابی است",
    });
    expect(fromChannel).toEqual({
      source: {
        externalKey: "tg:-100112233",
        name: "کانال بنیادی کار",
        username: "bonyadi_kar",
        origin: "telegram_copy",
      },
      dedupeKey: "tg:-100112233:421",
      postUrl: "https://t.me/bonyadi_kar/421",
    });

    const fromHidden = extractTelegramOrigin({
      message_id: 51,
      chat: { id: -100999, type: "channel", title: "My Inbox" },
      forward_origin: { type: "hidden_user", date: 1700000000, sender_user_name: "تحلیلگر ناشناس" },
      text: "نکته مهم",
    });
    expect(fromHidden.source).toMatchObject({
      externalKey: "tg_name:تحلیلگر ناشناس",
      name: "تحلیلگر ناشناس",
    });

    // Non-forwarded copy-paste from a forward-restricted channel picks up @handle signature
    const copied = extractTelegramOrigin({
      message_id: 52,
      chat: { id: 12345, type: "private", first_name: "علی" },
      text: "تحلیل تکنیکال فولاد\n@LockedChannel",
    });
    expect(copied.source).toMatchObject({
      externalKey: "handle:lockedchannel",
      username: "LockedChannel",
      origin: "telegram_copy",
    });
  });

  it("builds a scoped HTTP ProxyAgent without exposing credentials in safeLabel and rejects invalid protocols", async () => {
    const built = buildScopedProxyAgent("http://stock:s3cr3t@stock-telegram-proxy:8080");
    expect(built.safeLabel).toBe("http://stock-telegram-proxy:8080");
    expect(built.safeLabel).not.toContain("s3cr3t");
    await built.agent.close();

    expect(() => buildScopedProxyAgent("socks5://127.0.0.1:1080")).toThrow(/http:\/\/ or https:\/\//);
    expect(() => buildScopedProxyAgent("not-a-url")).toThrow(/valid URL/);
  });
});

describe("Telegram inbox bot router and cross-platform Bale unification", () => {
  it("binds a Telegram channel, ingests a forwarded signal with t.me permalink, alerts Bale PV, and unifies @username sources with Bale fallback", async () => {
    const tg = makeMockTelegram();
    const bale = makeMockBale();
    const branch = await forkBranchFromMain(ws(), sources, {
      name: "branch-tg",
      allocationMode: "percent_of_equity",
      allocationValue: 15n,
    });

    // Simulate a prior Bale fallback item for the same channel (@bonyadi_kar)
    const balePrior = await ingestChannelItem(ws(), sources, {
      dedupeKey: "bale_fwd:999:1",
      source: { externalKey: "handle:bonyadi_kar", name: "@bonyadi_kar", username: "bonyadi_kar", origin: "telegram_copy" },
      kind: "analysis",
      symbols: ["فولاد"],
      primarySymbol: "فولاد",
      summary: "گزارش قبلی از مسیر پشتیبان بله",
      rawText: "متن قبلی @bonyadi_kar",
    });

    // Also bind a Bale inbox with the same numeric chat ID to prove platform-scoped uniqueness
    const baleBindCode = await createLinkCode(ws());
    await bindInboxChannelByCode(ctx.db, {
      code: baleBindCode.code,
      baleChatId: "-100888",
      title: "گروه پشتیبان بله",
      platform: "bale",
    });

    const deps: TelegramHandlerDeps = {
      db: ctx.db,
      telegram: tg.client,
      bale: bale.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      extractSignal: async () => ({
        kind: "signal_buy",
        symbols: ["فولاد"],
        primarySymbol: "فولاد",
        entryPriceRial: 6_000,
        targetPriceRial: 7_500,
        stopLossRial: 5_400,
        summary: "فولاد سیگنال خرید جدید دارد.",
      }),
    };

    const tgBindCode = await createLinkCode(ws());
    await handleTelegramUpdate(deps, {
      update_id: 1,
      channel_post: {
        message_id: 10,
        chat: { id: -100888, type: "channel", title: "اینباکس تلگرام من" },
        text: `/bind ${tgBindCode.code}`,
      },
    });
    expect(tg.sent.at(-1)?.text).toMatch(/اینباکس تلگرام متصل شد/);

    const allInboxes = await listInboxChannels(ws());
    expect(allInboxes.map((i) => `${i.platform}:${i.baleChatId}`).toSorted()).toEqual([
      "bale:-100888",
      "telegram:-100888",
    ]);

    const sentBeforeForward = tg.sent.length;
    await handleTelegramUpdate(deps, {
      update_id: 2,
      channel_post: {
        message_id: 11,
        chat: { id: -100888, type: "channel", title: "اینباکس تلگرام من" },
        forward_origin: {
          type: "channel",
          date: 1700000000,
          chat: { id: -100555666, type: "channel", title: "کانال بنیادی کار", username: "Bonyadi_Kar" },
          message_id: 777,
        },
        text: "فولاد در محدوده ۶۰۰۰ ریال جذاب است",
      },
    });

    // Silent in Telegram channel, instant alert in Bale PV with branch action button
    expect(tg.sent.length).toBe(sentBeforeForward);
    const alert = bale.sent.find((m) => m.chatId === "777" && m.text.includes("تلاقی با سبد"));
    expect(alert).toBeDefined();
    expect(alert?.text).toContain("کانال بنیادی کار");
    expect(alert?.replyMarkup?.inline_keyboard.flat().some((b) => b.callback_data?.startsWith(`bradd:${branch.id}:`))).toBe(true);

    // Saved with exact t.me permalink AND unified onto the existing signal_source (no split scorecard!)
    const [saved] = await ctx.db
      .select()
      .from(channelItem)
      .where(eq(channelItem.dedupeKey, "tg:-100555666:777"));
    expect(saved?.postUrl).toBe("https://t.me/Bonyadi_Kar/777");
    expect(saved?.sourceId).toBe(balePrior.item.sourceId);

    const sourcesForOrg = await ctx.db.select().from(signalSource).where(eq(signalSource.organizationId, "org"));
    expect(sourcesForOrg).toHaveLength(1);
    expect(sourcesForOrg[0]).toMatchObject({
      externalKey: "tg:-100555666",
      name: "کانال بنیادی کار",
    });

    // Direct PV binding & confirmation reply
    const pvBindCode = await createLinkCode(ws());
    await handleTelegramUpdate(deps, {
      update_id: 3,
      message: {
        message_id: 20,
        chat: { id: 555001, type: "private", first_name: "آرش" },
        text: `/bind ${pvBindCode.code}`,
      },
    });
    expect(tg.sent.at(-1)?.text).toMatch(/متصل شد/);

    await handleTelegramUpdate(deps, {
      update_id: 4,
      message: {
        message_id: 21,
        chat: { id: 555001, type: "private", first_name: "آرش" },
        forward_origin: {
          type: "channel",
          date: 1700000100,
          chat: { id: -100555666, type: "channel", title: "کانال بنیادی کار", username: "Bonyadi_Kar" },
          message_id: 778,
        },
        text: "به‌روزرسانی تحلیل فولاد",
      },
    });
    expect(tg.sent.at(-1)?.text).toMatch(/✅ ثبت شد/);
    expect(tg.sent.at(-1)?.replyToMessageId).toBe(21);
  });

  it("persists voice transcript into rawText and falls back to caption when media download fails", async () => {
    const tg = makeMockTelegram();
    const deps: TelegramHandlerDeps = {
      db: ctx.db,
      telegram: tg.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      extractSignal: async () => ({
        kind: "analysis",
        symbols: ["دجابر", "دبالک"],
        primarySymbol: "دجابر",
        entryPriceRial: null,
        targetPriceRial: null,
        stopLossRial: null,
        summary: "تحلیل بنیادی دجابر و دبالک",
        transcript: "متن کامل پیاده‌شده از ویس موسوی درباره دجابر و دبالک.",
      }),
    };

    await handleTelegramUpdate(deps, {
      update_id: 10,
      channel_post: {
        message_id: 30,
        chat: { id: -100888, type: "channel", title: "اینباکس تلگرام من" },
        forward_origin: {
          type: "channel",
          date: 1700000200,
          chat: { id: -100777888, type: "channel", title: "Eco finance|موسوی|", username: "ecomousavi" },
          message_id: 900,
        },
        caption: "۱۰ نماد بنیادی: دجابر",
        voice: { file_id: "voice-mousavi", mime_type: "audio/ogg", duration: 627 },
      },
    });

    const [savedVoice] = await ctx.db
      .select()
      .from(channelItem)
      .where(eq(channelItem.dedupeKey, "tg:-100777888:900"));
    expect(savedVoice?.rawText).toContain("۱۰ نماد بنیادی: دجابر");
    expect(savedVoice?.rawText).toContain("[متن پیوست صوتی]:");
    expect(savedVoice?.rawText).toContain("متن کامل پیاده‌شده از ویس موسوی");

    // If media download throws (e.g. >15MB or timeout), caption-only ingestion still succeeds instead of dropping the post
    const failingTg = makeMockTelegram();
    failingTg.client.downloadFile = async () => {
      throw new Error("Telegram file exceeds maximum allowed size.");
    };
    await handleTelegramUpdate(
      {
        ...deps,
        telegram: failingTg.client,
        extractSignal: async () => ({
          kind: "analysis",
          symbols: ["فولاد"],
          primarySymbol: "فولاد",
          entryPriceRial: null,
          targetPriceRial: null,
          stopLossRial: null,
          summary: "تحلیل فولاد از کپشن",
        }),
      },
      {
        update_id: 11,
        channel_post: {
          message_id: 31,
          chat: { id: -100888, type: "channel", title: "اینباکس تلگرام من" },
          forward_origin: {
            type: "channel",
            date: 1700000300,
            chat: { id: -100777888, type: "channel", title: "Eco finance|موسوی|", username: "ecomousavi" },
            message_id: 901,
          },
          caption: "کپشن مهم فولاد همراه با فایل خیلی حجیم",
          voice: { file_id: "huge-voice", mime_type: "audio/ogg", duration: 1800 },
        },
      },
    );

    const [savedFallback] = await ctx.db
      .select()
      .from(channelItem)
      .where(eq(channelItem.dedupeKey, "tg:-100777888:901"));
    expect(savedFallback).toBeDefined();
    expect(savedFallback?.rawText).toBe("کپشن مهم فولاد همراه با فایل خیلی حجیم");
    expect(savedFallback?.mediaFileKey).toBeNull();
  });
});
