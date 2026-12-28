import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { codalAlert, instrument, member, organization, user } from "@/db/schema";
import { createConversation, loadMessages } from "@/lib/chat/conversations";
import { forkBranchFromMain } from "@/lib/channels/service";
import { replay } from "@/lib/ledger/engine";
import type { MarketSources } from "@/lib/market/sources";
import { listMemories, suggestMemory } from "@/lib/memory/service";
import { createAccount, createBroker, createHolder, loadEvents, recordOpeningBalance } from "@/lib/portfolio/service";
import { createTradeImportProposal, getProposal } from "@/lib/proposals/service";
import { createTestDb } from "@/test/db";

import { handleBaleUpdate, type BaleHandlerDeps } from "./bot";
import { inferMediaType, type BaleClient, type BaleInlineKeyboard } from "./client";
import { formatMarkdownForBale } from "./format";
import { createLinkCode, redeemLinkCode } from "./link";
import { understandBaleAudio } from "./media";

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

function makeMockBale(options?: { failEditText?: boolean }) {
  const sent: { chatId: string; text: string; replyMarkup?: BaleInlineKeyboard }[] = [];
  const edited: { chatId: string; messageId: number }[] = [];
  const editedTexts: { chatId: string; messageId: number; text: string; replyMarkup?: BaleInlineKeyboard }[] = [];
  const chatActions: { chatId: string; action: string }[] = [];
  const answered: { id: string; text?: string }[] = [];
  const client: BaleClient = {
    getUpdates: async () => [],
    sendMessage: async (input) => {
      sent.push({ chatId: input.chatId, text: input.text, replyMarkup: input.replyMarkup });
      return { message_id: sent.length };
    },
    editMessageText: async (input) => {
      if (options?.failEditText) throw new Error("editMessageText unsupported");
      editedTexts.push({ chatId: input.chatId, messageId: input.messageId, text: input.text, replyMarkup: input.replyMarkup });
    },
    sendChatAction: async (input) => {
      chatActions.push({ chatId: input.chatId, action: input.action });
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
  return { client, sent, edited, editedTexts, chatActions, answered };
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
    expect(bale.sent.at(-1)?.text).toMatch(/پیام صوتی دریافت شد/);
    expect(bale.editedTexts.some((e) => e.text.includes("در حال شنیدن"))).toBe(true);
    expect(bale.editedTexts.at(-1)?.text).toContain("۱ میلیون تومان");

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

  it("binds a Bale inbox channel via /bind, ingests a forwarded signal, alerts overlap, and adds to a branch via inline button", async () => {
    const bale = makeMockBale();
    const branch = await forkBranchFromMain(ws(), sources, {
      name: "branch-b",
      allocationMode: "percent_of_equity",
      allocationValue: 20n,
    });
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant: async () => ({ text: "", proposals: [], memorySuggestions: [] }),
      understandAudio: async () => "",
      extractSignal: async () => ({
        kind: "signal_buy",
        symbols: ["فولاد"],
        primarySymbol: "فولاد",
        entryPriceRial: 5_000,
        targetPriceRial: 6_500,
        stopLossRial: 4_500,
        summary: "فولاد در محدوده ۵۰۰۰ خریدنی است.",
      }),
    };

    const { code } = await createLinkCode(ws());
    await handleBaleUpdate(deps, {
      update_id: 10,
      channel_post: {
        message_id: 100,
        chat: { id: -99001, title: "اینباکس تحلیلی", type: "channel" },
        text: `/bind ${code}`,
      },
    });
    expect(bale.sent.at(-1)?.text).toMatch(/متصل شد/);

    await handleBaleUpdate(deps, {
      update_id: 11,
      channel_post: {
        message_id: 101,
        chat: { id: -99001, title: "اینباکس تحلیلی", type: "channel" },
        forward_from_chat: { id: 50001, title: "کانال تحلیلگر برتر", username: "top_analyst" },
        forward_from_message_id: 42,
        text: "فولاد خریدنی است",
      },
    });

    const alertMsg = bale.sent.find((m) => m.chatId === "777" && m.text.includes("تلاقی با سبد"));
    expect(alertMsg).toBeDefined();
    const branchBtn = alertMsg?.replyMarkup?.inline_keyboard.flat().find((b) => b.callback_data?.startsWith(`bradd:${branch.id}:`));
    expect(branchBtn?.callback_data).toBeDefined();

    await handleBaleUpdate(deps, {
      update_id: 12,
      callback_query: {
        id: "cb-bradd",
        from: { id: 777 },
        message: { message_id: 200, chat: { id: 777 } },
        data: branchBtn!.callback_data!,
      },
    });
    expect(bale.sent.at(-1)?.text).toMatch(/روی شاخه ثبت شد/);

    await handleBaleUpdate(deps, {
      update_id: 13,
      message: { message_id: 201, from: { id: 777 }, chat: { id: 777 }, text: "/digest" },
    });
    expect(bale.sent.at(-1)?.text).toContain("فولاد");
  });

  it("streams live status and text edits, splits long replies into follow-up messages, and handles errors/fallbacks", async () => {
    const bale = makeMockBale();
    const longReply = `${"بخش اول تحلیل بازار.\n".repeat(220)}بخش پایانی پاسخ.`;
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      streamEditIntervalMs: 0,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant: async ({ progress }) => {
        await progress?.onStatus?.("📊 در حال بررسی پرتفوی شما...");
        await progress?.onTextDelta?.("سلام! در حال نوشتن تحلیل...");
        return {
          text: longReply,
          proposals: [{ proposalId: "p-1", title: "خرید فولاد", link: "/proposals/p-1" }],
          memorySuggestions: [],
        };
      },
      understandAudio: async () => "",
    };

    await handleBaleUpdate(deps, {
      update_id: 14,
      message: { message_id: 300, from: { id: 777 }, chat: { id: 777 }, text: "سلام تحلیل کامل بده" },
    });

    // Immediate ack was sent first, then edited live with tool status, stream preview, and chunk 1
    expect(bale.sent[0]?.text).toMatch(/پیام دریافت شد/);
    expect(bale.chatActions.some((a) => a.action === "typing")).toBe(true);
    expect(bale.editedTexts.some((e) => e.text.includes("بررسی پرتفوی"))).toBe(true);
    expect(bale.editedTexts.some((e) => e.text.includes("▍"))).toBe(true);
    // Overflow chunk was sent as a follow-up message carrying the inline keyboard
    expect(bale.sent.length).toBeGreaterThanOrEqual(2);
    expect(bale.sent.at(-1)?.text).toContain("بخش پایانی پاسخ.");
    expect(bale.sent.at(-1)?.replyMarkup?.inline_keyboard.length).toBeGreaterThan(0);

    // Fallback to sendMessage when editMessageText fails and error message replaces status on failure
    const fallbackBale = makeMockBale({ failEditText: true });
    await handleBaleUpdate(
      {
        ...deps,
        bale: fallbackBale.client,
        runAssistant: async () => {
          throw new Error("gateway timeout");
        },
      },
      {
        update_id: 15,
        message: { message_id: 301, from: { id: 777 }, chat: { id: 777 }, text: "تست خطا" },
      },
    );
    expect(fallbackBale.sent[0]?.text).toMatch(/پیام دریافت شد/);
    expect(fallbackBale.sent.at(-1)?.text).toMatch(/نتوانست پاسخ بدهد/);
  });

  it("renders interactive main menu, inline buttons under replies, and handles menu/cursor callbacks", async () => {
    const bale = makeMockBale();
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      appBaseUrl: "https://stock.solop.ir",
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant: async () => ({ text: "پاسخ کوتاه", proposals: [], memorySuggestions: [] }),
      understandAudio: async () => "",
    };

    // /start opens the interactive main menu with buttons
    await handleBaleUpdate(deps, {
      update_id: 20,
      message: { message_id: 400, from: { id: 777 }, chat: { id: 777 }, text: "/start" },
    });
    const startButtons = bale.sent.at(-1)?.replyMarkup?.inline_keyboard.flat() ?? [];
    expect(startButtons.some((b) => b.callback_data === "cmd:portfolio")).toBe(true);
    expect(startButtons.some((b) => b.callback_data === "cmd:digest")).toBe(true);
    expect(startButtons.some((b) => b.callback_data === "cmd:cursor_menu")).toBe(true);

    // Tapping "cmd:portfolio" edits the menu message with portfolio summary
    await handleBaleUpdate(deps, {
      update_id: 21,
      callback_query: { id: "cb-port", from: { id: 777 }, message: { message_id: 1, chat: { id: 777 } }, data: "cmd:portfolio" },
    });
    expect(bale.editedTexts.at(-1)?.text).toContain("وضعیت سریع سبد");

    // Tapping "cursor:cut" updates cursor and edits view with digest + buttons
    await handleBaleUpdate(deps, {
      update_id: 22,
      callback_query: { id: "cb-cut", from: { id: 777 }, message: { message_id: 1, chat: { id: 777 } }, data: "cursor:cut" },
    });
    expect(bale.editedTexts.at(-1)?.text).toContain("خلاصهٔ کانال‌ها");
    expect(bale.answered.at(-1)?.text).toContain("خط برش");

    // Normal assistant reply also includes quick-action footer buttons
    await handleBaleUpdate(deps, {
      update_id: 23,
      message: { message_id: 401, from: { id: 777 }, chat: { id: 777 }, text: "سلام" },
    });
    const replyButtons = bale.editedTexts.at(-1)?.replyMarkup?.inline_keyboard.flat() ?? [];
    expect(replyButtons.some((b) => b.callback_data === "cmd:menu")).toBe(true);
    expect(replyButtons.some((b) => b.callback_data === "cmd:new")).toBe(true);
  });

  it("supports /save in Bale PV as a direct fallback to ingest channel posts without a group", async () => {
    const bale = makeMockBale();
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant: async () => ({ text: "", proposals: [], memorySuggestions: [] }),
      understandAudio: async () => "",
      extractSignal: async () => ({
        kind: "analysis",
        symbols: ["فولاد"],
        primarySymbol: "فولاد",
        entryPriceRial: null,
        targetPriceRial: null,
        stopLossRial: null,
        summary: "تحلیل اضطراری از پی‌وی بله",
      }),
    };

    await handleBaleUpdate(deps, {
      update_id: 24,
      message: {
        message_id: 500,
        from: { id: 777 },
        chat: { id: 777 },
        text: "/save گزارش تولید فولاد عالی بود\n@emergency_channel",
      },
    });
    expect(bale.sent.at(-1)?.text).toMatch(/✅ در فید کانال‌ها ثبت شد/);
    expect(bale.sent.at(-1)?.text).toContain("@emergency_channel");
  });

  it("inlines PDF documents sent in Bale PV, infers PDF MIME from generic hints, and formats Markdown bold for Bale", async () => {
    expect(inferMediaType("_پیوست نامه_621_.pdf", "application/octet-stream; charset=binary")).toBe("application/pdf");
    expect(inferMediaType("doc.pdf", "binary/octet-stream", "application/x-pdf")).toBe("application/pdf");

    expect(
      formatMarkdownForBale(
        "### تحلیل\n- **بکهنوج**\n- **ونیرو**\n`keep **code**`\n[کدال](https://codal.ir)\n[صفحهٔ کانال‌ها](/channels)",
        "https://stock.solop.ir",
      ),
    ).toBe(
      "*تحلیل*\n- *بکهنوج*\n- *ونیرو*\n`keep **code**`\nکدال (https://codal.ir)\nصفحهٔ کانال‌ها (https://stock.solop.ir/channels)",
    );

    expect(
      formatMarkdownForBale(
        "| نماد اصلی | نمادهای مرتبط | خلاصه |\n|---|---|---|\n| سبزوا | سبزوا، تاصیکو | پیشنهاد زیر نظر گرفتن |\n| ثمسکن | ثمسکن، وساخت | تحلیل P/NAV |",
      ),
    ).toBe(
      "• *سبزوا* — نمادهای مرتبط: سبزوا، تاصیکو · خلاصه: پیشنهاد زیر نظر گرفتن\n• *ثمسکن* — نمادهای مرتبط: ثمسکن، وساخت · خلاصه: تحلیل P/NAV",
    );
    expect(formatMarkdownForBale("باز کن [صفحهٔ کانال‌ها](/channels)")).toBe("باز کن صفحهٔ کانال‌ها");

    const bale = makeMockBale();
    bale.client.downloadFile = async () => ({
      bytes: new Uint8Array([37, 80, 68, 70]),
      fileName: "decree.pdf",
      mediaType: "application/pdf",
    });
    const runAssistant = vi.fn<NonNullable<BaleHandlerDeps["runAssistant"]>>(async () => ({
      text: "دو نماد:\n- **بکهنوج**\n- **ونیرو**",
      proposals: [],
      memorySuggestions: [],
    }));
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant,
      understandAudio: async () => "",
    };

    await handleBaleUpdate(deps, {
      update_id: 25,
      message: {
        message_id: 501,
        from: { id: 777 },
        chat: { id: 777 },
        caption: "این فایل را بخوان",
        document: { file_id: "pdf-1", file_name: "decree.pdf", mime_type: "application/pdf" },
      },
    });

    expect(runAssistant).toHaveBeenCalledTimes(1);
    const callArg = runAssistant.mock.calls[0][0];
    expect(callArg.inlineImages.size).toBe(1);
    expect([...callArg.inlineImages.values()][0]).toMatch(/^data:application\/pdf;base64,/);
    expect(bale.editedTexts.at(-1)?.text).toBe("دو نماد:\n- *بکهنوج*\n- *ونیرو*");
  });

  it("reads the quoted Codal notification for this turn only", async () => {
    const url = "https://codal.ir/Reports/Decision.aspx?LetterSerial=abc";
    const cells = [{ address: "E7", rowSequence: 7, columnSequence: 5, value: 2573194 }];
    const data = { sheets: [{ tables: [{ cells }] }] };
    const bale = makeMockBale();
    await ctx.db.insert(codalAlert).values({
      organizationId: "org", symbol: "ثمسکن", tracingNo: "901", title: "فعالیت ماهانه",
      publishDateTime: "1405/10/07", url, notifiedAt: new Date(),
    });
    const runAssistant = vi.fn<NonNullable<BaleHandlerDeps["runAssistant"]>>(async () => ({
      text: "گزارش دریافت شد", proposals: [], memorySuggestions: [],
    }));
    vi.stubEnv("MARKET_OFFLINE", "0");
    vi.stubGlobal("fetch", async () => new Response("var datasource = " + JSON.stringify(data) + ";"));
    try {
      await handleBaleUpdate({ db: ctx.db, bale: bale.client, sources, runAssistant }, {
        update_id: 902,
        message: {
          message_id: 902, from: { id: 777 }, chat: { id: 777 }, text: "چطور بوده؟",
          reply_to_message: { message_id: 901, chat: { id: 777 }, text: "📢 گزارش جدید کدال — ثمسکن\nکد پیگیری: ۹۰۱" },
        },
      });
      const input = runAssistant.mock.calls[0][0];
      expect(JSON.stringify(input.transcript.at(-1))).toContain("E7=2573194");
      expect(bale.editedTexts.at(-1)?.replyMarkup?.inline_keyboard[0][0].url).toBe(url);
      expect(JSON.stringify(await loadMessages(ws(), input.conversationId!))).not.toContain("E7=2573194");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("includes reply_to_message context when replying to a Bale alert and handles audio/ogg voice messages without crashing", async () => {
    const bale = makeMockBale();
    const runAssistant = vi.fn<NonNullable<BaleHandlerDeps["runAssistant"]>>(async () => ({
      text: "تحلیل ثمسکن مثبت است.",
      proposals: [],
      memorySuggestions: [],
    }));
    const deps: BaleHandlerDeps = {
      db: ctx.db,
      bale: bale.client,
      sources,
      appBaseUrl: "https://stock.solop.ir",
      storagePut: async ({ fileName }) => ({ key: `org/2026/12/${fileName}` }),
      runAssistant,
      understandAudio: async () => "",
    };

    await handleBaleUpdate(deps, {
      update_id: 26,
      message: {
        message_id: 510,
        from: { id: 777 },
        chat: { id: 777 },
        text: "براساس این تلاقی به نفعش هست یا به ضرر؟",
        reply_to_message: {
          message_id: 499,
          chat: { id: 777 },
          text: "🔔 تلاقی با سبد شما (ثمسکن) — تحلیل\nمنبع: Hossein Rezaei\n🔗 https://stock.solop.ir/channels/posts/a94e4d7d-0388-43fa-9c18-c71ca952e9b3",
        },
      },
    });

    const lastUserMsg = runAssistant.mock.calls[0]?.[0].transcript.at(-1);
    const textPart = lastUserMsg?.parts.find((p) => p.type === "text");
    expect(textPart && "text" in textPart ? textPart.text : "").toContain("🔔 تلاقی با سبد شما (ثمسکن)");
    expect(textPart && "text" in textPart ? textPart.text : "").toContain("براساس این تلاقی به نفعش هست یا به ضرر؟");

    const aiConfig = {
      name: "test-gw",
      baseURL: "https://gw.test/v1",
      apiKey: "secret",
      models: { agent: "a", vision: "gemini-flash", light: "l" },
    };

    // 1. Transcription endpoint path for audio/ogg
    const transcribeFetch = vi.fn<typeof fetch>(async (url) => {
      expect(String(url)).toBe("https://gw.test/v1/audio/transcriptions");
      return new Response(JSON.stringify({ text: "وضعیت ثمسکن چطوره؟" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const transcribed = await understandBaleAudio(new Uint8Array([79, 103, 103, 83]), "audio/ogg", undefined, {
      aiConfig,
      fetchFn: transcribeFetch,
      transcriptionModel: "whisper-1",
    });
    expect(transcribed).toBe("وضعیت ثمسکن چطوره؟");

    // 2. Direct multimodal chat/completions fallback for audio/ogg when MODEL_TRANSCRIPTION is unset
    const chatFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe("https://gw.test/v1/chat/completions");
      const parsed = JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown }> };
      expect(JSON.stringify(parsed.messages)).toContain('"format":"ogg"');
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "تحلیل ثمسکن رو بگو" } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const understood = await understandBaleAudio(new Uint8Array([79, 103, 103, 83]), "audio/ogg; codecs=opus", undefined, {
      aiConfig,
      fetchFn: chatFetch,
      transcriptionModel: "",
    });
    expect(understood).toBe("تحلیل ثمسکن رو بگو");
  });
});
