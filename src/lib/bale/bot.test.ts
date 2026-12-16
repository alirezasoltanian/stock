import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { instrument, member, organization, user } from "@/db/schema";
import { createConversation, loadMessages } from "@/lib/chat/conversations";
import { replay } from "@/lib/ledger/engine";
import type { MarketSources } from "@/lib/market/sources";
import { listMemories, suggestMemory } from "@/lib/memory/service";
import { createAccount, createBroker, createHolder, loadEvents, recordOpeningBalance } from "@/lib/portfolio/service";
import { createTradeImportProposal, getProposal } from "@/lib/proposals/service";
import { createTestDb } from "@/test/db";

import { handleBaleUpdate, type BaleHandlerDeps } from "./bot";
import type { BaleClient, BaleInlineKeyboard } from "./client";
import { createLinkCode, redeemLinkCode } from "./link";

const FOLAD = "46348559193224090";

const sources = {
  tsetmc: {
    search: async (query: string) =>
      query === "فولاد" ? [{ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse" }] : [],
    quote: async () => ({ tradeDate: "2026-11-11", closeRial: 5_000n, lastRial: 5_000n, yesterdayRial: 4_900n }),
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
let accountId: string;

function makeMockBale() {
  const sent: { chatId: string; text: string; replyMarkup?: BaleInlineKeyboard }[] = [];
  const edited: { chatId: string; messageId: number }[] = [];
  const answered: { id: string; text?: string }[] = [];
  const client: BaleClient = {
    getUpdates: async () => [],
    sendMessage: async (input) => {
      sent.push({ chatId: input.chatId, text: input.text, replyMarkup: input.replyMarkup });
      return { message_id: sent.length };
    },
    editMessageReplyMarkup: async (input) => {
      edited.push({ chatId: input.chatId, messageId: input.messageId });
    },
    answerCallbackQuery: async (id, text) => {
      answered.push({ id, text });
    },
    downloadFile: async (fileId, hint) => ({
      bytes: new Uint8Array([1, 2, 3, 4]),
      fileName: hint?.fileName ?? `${fileId}.ogg`,
      mediaType: hint?.mediaType ?? "audio/ogg",
    }),
  };
  return { client, sent, edited, answered };
}

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(user).values([
    { id: "u1", name: "owner", email: "o@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() },
    { id: "u2", name: "viewer", email: "v@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() },
  ]);
  await ctx.db.insert(member).values([
    { id: "m1", organizationId: "org", userId: "u1", role: "owner", createdAt: new Date() },
    { id: "m2", organizationId: "org", userId: "u2", role: "viewer", createdAt: new Date() },
  ]);
  await ctx.db.insert(instrument).values({ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse", kind: "stock", sectorName: "فلزات اساسی" });
  const holder = await createHolder(ws(), "خودم");
  const broker = await createBroker(ws(), "مفید");
  accountId = (await createAccount(ws(), { holderId: holder.id, brokerId: broker.id })).id;
  await recordOpeningBalance(ws(), { accountId, date: "2026-11-10", cashRial: 10_000_000n, positions: [] });
}, 60_000);
afterAll(() => ctx.close());

describe("Bale bot router", () => {
  it("blocks unlinked strangers and links a member via /start <CODE>", async () => {
    const bale = makeMockBale();
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant: async () => ({ text: "پاسخ", proposals: [], memorySuggestions: [] }),
      understandAudio: async () => "متن صدا",
    };

    await handleBaleUpdate(deps, {
      update_id: 1,
      message: { message_id: 10, from: { id: 777 }, chat: { id: 777 }, text: "سلام" },
    });
    expect(bale.sent[0]?.text).toMatch(/متصل نشده|کد اتصال/);

    const { code } = await createLinkCode(ws());
    await handleBaleUpdate(deps, {
      update_id: 2,
      message: { message_id: 11, from: { id: 777, username: "ali" }, chat: { id: 777 }, text: `/start ${code}` },
    });
    expect(bale.sent[1]?.text).toMatch(/متصل شد/);
  });

  it("shares conversations with web via /chats and /new and processes native multimodal voice messages", async () => {
    const webChat = await createConversation(ws(), "web");
    const bale = makeMockBale();
    const understandAudio = vi.fn<NonNullable<BaleHandlerDeps["understandAudio"]>>(async () => "پورتفوی من الان چقدر می‌ارزد؟");
    const runAssistant = vi.fn<NonNullable<BaleHandlerDeps["runAssistant"]>>(async () => ({
      text: "ارزش فعلی ۱ میلیون تومان است.",
      proposals: [],
      memorySuggestions: [],
    }));
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant,
      understandAudio,
    };

    // List chats and pick the web conversation
    await handleBaleUpdate(deps, {
      update_id: 3,
      message: { message_id: 12, from: { id: 777 }, chat: { id: 777 }, text: "/chats" },
    });
    const chatButtons = bale.sent.at(-1)?.replyMarkup?.inline_keyboard.flat() ?? [];
    expect(chatButtons.some((btn) => btn.callback_data === `chat:${webChat.id}`)).toBe(true);

    await handleBaleUpdate(deps, {
      update_id: 4,
      callback_query: { id: "cb-chat", from: { id: 777 }, message: { message_id: 12, chat: { id: 777 } }, data: `chat:${webChat.id}` },
    });

    // Send a voice message directly (native multimodal path)
    await handleBaleUpdate(deps, {
      update_id: 5,
      message: {
        message_id: 13,
        from: { id: 777 },
        chat: { id: 777 },
        voice: { file_id: "voice-1", mime_type: "audio/ogg", duration: 5 },
      },
    });
    expect(understandAudio).toHaveBeenCalledTimes(1);
    expect(runAssistant).toHaveBeenCalledTimes(1);
    const messages = await loadMessages(ws(), webChat.id);
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("user");
    expect(messages[1].role).toBe("assistant");
    expect(bale.sent.at(-1)?.text).toContain("۱ میلیون تومان");

    // /new creates a brand new Bale conversation
    await handleBaleUpdate(deps, {
      update_id: 6,
      message: { message_id: 14, from: { id: 777 }, chat: { id: 777 }, text: "/new" },
    });
    expect(bale.sent.at(-1)?.text).toMatch(/گفتگوی تازه/);
  });

  it("approves a trade proposal and a memory suggestion via inline buttons, and enforces viewer permissions", async () => {
    const proposal = await createTradeImportProposal(ws(), sources, {
      accountId,
      source: "agent",
      trades: [{ symbol: "فولاد", side: "buy", date: "2026-11-12", quantity: 500n, priceRial: 5_000n, feeRial: 0n }],
    });
    const { memory } = await suggestMemory(ws(), { content: "سهام دلاری ترجیح دارد", category: "preference" });

    // Bind viewer u2 to Bale user 888
    const viewerCode = await createLinkCode({ db: ctx.db, organizationId: "org", userId: "u2" });
    await redeemLinkCode(ctx.db, { code: viewerCode.code, baleUserId: "888", baleChatId: "888" });

    const bale = makeMockBale();
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant: async () => ({
        text: "پیشنهاد آماده شد.",
        proposals: [{ proposalId: proposal.id, title: proposal.title, link: `/proposals/${proposal.id}` }],
        memorySuggestions: [{ memoryId: memory.id, content: memory.content }],
      }),
      understandAudio: async () => "",
    };

    // Viewer cannot approve proposal
    await handleBaleUpdate(deps, {
      update_id: 7,
      callback_query: {
        id: "cb-viewer",
        from: { id: 888 },
        message: { message_id: 20, chat: { id: 888 } },
        data: `prop:approve:${proposal.id}`,
      },
    });
    expect((await getProposal(ws(), proposal.id)).status).toBe("pending");
    expect(bale.answered.at(-1)?.text).toMatch(/دسترسی|مجوز/);

    // Owner approves proposal via inline button -> ledger updates atomically
    await handleBaleUpdate(deps, {
      update_id: 8,
      callback_query: {
        id: "cb-owner-prop",
        from: { id: 777 },
        message: { message_id: 21, chat: { id: 777 } },
        data: `prop:approve:${proposal.id}`,
      },
    });
    expect((await getProposal(ws(), proposal.id)).status).toBe("applied");
    const state = replay((await loadEvents(ws(), [accountId])).map((e) => e.event));
    expect(state.positions.get(FOLAD)?.quantity).toBe(500n);
    expect(bale.edited).toContainEqual({ chatId: "777", messageId: 21 });

    // Owner approves memory suggestion via inline button
    await handleBaleUpdate(deps, {
      update_id: 9,
      callback_query: {
        id: "cb-owner-mem",
        from: { id: 777 },
        message: { message_id: 22, chat: { id: 777 } },
        data: `mem:approve:${memory.id}`,
      },
    });
    expect((await listMemories(ws(), "active")).some((m) => m.id === memory.id)).toBe(true);
  });
});
