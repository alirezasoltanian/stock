import { convertToModelMessages, type UIMessage } from "ai";
import { and, eq } from "drizzle-orm";

import { channelItem, codalAlert } from "@/db/schema";
import type { Db } from "@/db/types";
import { createAssistant } from "@/lib/agent/agent";
import { roleCan } from "@/lib/auth/permissions";
import { notifyChannelSignalOnBale } from "@/lib/channels/alerts";
import { baleCitations, feedSources, type FeedSource } from "@/lib/channels/citations";
import { postLink } from "@/lib/channels/post-links";
import { ITEM_KIND_LABELS, extractForwardSource } from "@/lib/channels/engine";
import { appendAudioTranscript, extractChannelSignal, type ExtractedChannelSignal } from "@/lib/channels/extract";
import {
  applySignalToBranch,
  bindInboxChannelByCode,
  channelsDashboard,
  getContextCursor,
  getInboxChannelByChatId,
  ingestChannelItem,
  listActiveChannelItems,
  makeDedupeKey,
  updateContextCursor,
} from "@/lib/channels/service";
import { forModel, isInlineModelType } from "@/lib/chat/attachments";
import {
  createConversation,
  getConversation,
  listConversations,
  loadMessages,
  provisionalTitleFrom,
  saveMessages,
  updateConversationTitle,
} from "@/lib/chat/conversations";
import { optionalContext } from "@/lib/chat/optional-context";
import { generateConversationTitle } from "@/lib/chat/title";
import { loadWorkspaceMcpTools } from "@/lib/connectors/service";
import { formatToman } from "@/lib/format";
import { codalReplyUrl, loadCodalReport } from "@/lib/market/codal-report";
import { toLatinDigits } from "@/lib/dates";
import type { MarketSources } from "@/lib/market/sources";
import { decideMemory, loadActiveMemoryPrompt } from "@/lib/memory/service";
import { portfolioOverview } from "@/lib/portfolio/overview";
import { listAccounts, type WorkspaceCtx } from "@/lib/portfolio/service";
import {decideWatch,pendingWatches,decisionLabels} from "@/lib/technical/proposals";
import { approveProposal, listProposals, rejectProposal } from "@/lib/proposals/service";
import { buildSkillIndexPrompt } from "@/lib/skills/service";
import { fileStorage } from "@/lib/storage";

import {
  MAX_MESSAGE_CHARS,
  splitLongText,
  type BaleBotCommand,
  type BaleCallbackQuery,
  type BaleClient,
  type BaleInlineButton,
  type BaleInlineKeyboard,
  type BaleMessage,
  type BaleUpdate,
} from "./client";
import { formatMarkdownForBale } from "./format";
import { getLinkByBaleUser, redeemLinkCode, setActiveConversation } from "./link";
import { understandBaleAudio } from "./media";

export type AssistantProgress = {
  onStatus?: (status: string) => void | Promise<void>;
  onTextDelta?: (accumulatedText: string) => void | Promise<void>;
};

export type AssistantTurnOutput = {
  channelSources?: FeedSource[];
  text: string;
  proposals: { proposalId: string; title: string; link: string }[];
  memorySuggestions: { memoryId: string; content: string }[];
};

export type BaleHandlerDeps = {
  db: Db;
  bale: BaleClient;
  sources: MarketSources;
  appBaseUrl?: string;
  streamEditIntervalMs?: number;
  storagePut?: (input: { workspaceId: string; fileName: string; contentType: string; body: Uint8Array }) => Promise<{ key: string }>;
  understandAudio?: (bytes: Uint8Array, mediaType: string, caption?: string) => Promise<string>;
  extractSignal?: (input: { text?: string; media?: { bytes: Uint8Array; mediaType: string; fileName?: string } }) => Promise<ExtractedChannelSignal>;
  runAssistant?: (input: {
    ctx: WorkspaceCtx;
    canWrite?: boolean;
    conversationId?: string;
    transcript: UIMessage[];
    inlineImages: Map<string, string>;
    progress?: AssistantProgress;
  }) => Promise<AssistantTurnOutput>;
};

const TOOL_STATUS_LABELS: Record<string, string> = {
  portfolio_overview: "📊 در حال بررسی پرتفوی شما...",
  list_accounts: "🏦 در حال بررسی حساب‌های کارگزاری...",
  list_proposals: "📋 در حال بررسی پیشنهادها...",
  list_ledger_entries: "📒 در حال بررسی تاریخچهٔ دفتر کل...",
  import_portfolio_file: "📥 در حال استخراج اطلاعات فایل یا تصویر...",
  propose_trades: "📝 در حال ساخت پیشنهاد معامله...",
  propose_cash_moves: "💸 در حال ساخت پیشنهاد واریز یا برداشت...",
  propose_transfer: "🔁 در حال ساخت پیشنهاد انتقال بین کارگزاری یا منابع...",
  list_capital_sources: "🗂️ در حال بررسی منابع سرمایه و صندوق‌های واحدی...",
  capital_source_report: "📊 در حال تهیهٔ گزارش دقیق منبع سرمایه...",
  instrument_quote: "📈 در حال استعلام قیمت لحظه‌ای از بازار...",
  instrument_history: "📉 در حال بررسی تاریخچهٔ قیمت نماد...",
  index_history: "📊 در حال دریافت تاریخچهٔ شاخص کل...",
  fee_estimate: "🧮 در حال محاسبهٔ کارمزد معامله...",
  check_trade_rules: "🛡️ در حال بررسی قواعد شخصی معامله...",
  list_journal_entries: "📓 در حال مرور ژورنال تصمیم...",
  create_journal_entry: "✍️ در حال ثبت یادداشت در ژورنال...",
  save_memory: "🧠 در حال ذخیره در حافظه...",
  suggest_memory: "💡 در حال آماده‌سازی پیشنهاد حافظه...",
  confirm_memory: "🧠 در حال به‌روزرسانی حافظه...",
  codal_search: "📰 در حال جستجو در اطلاعیه‌های کدال...",
  channel_feed: "📡 در حال خواندن فید کانال‌ها...",
  read_channel_post: "📄 در حال خواندن متن کامل و پیوست پست کانال...",
  channel_scorecard: "🏆 در حال بررسی کارنامهٔ کانال‌ها...",
  load_skill: "🧩 در حال بارگذاری اسکیل...",
  tool_search: "🔎 در حال پیدا کردن ابزار مناسب...",
};

function describeToolStep(toolName: string): string {
  return TOOL_STATUS_LABELS[toolName] ?? `⚙️ در حال اجرای ابزار ${toolName}...`;
}

function createLiveMessageTracker(
  bale: BaleClient,
  chatId: string,
  replyToMessageId: number,
  options?: { streamEditIntervalMs?: number },
) {
  const streamIntervalMs = options?.streamEditIntervalMs ?? 1100;
  let messageId: number | null = null;
  let lastText = "";
  let lastEditAt = 0;
  let queue: Promise<void> = Promise.resolve();

  const sendTyping = () => {
    void bale.sendChatAction?.({ chatId, action: "typing" }).catch(() => {});
  };

  const enqueue = (task: () => Promise<void>) => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };

  const editSafe = async (text: string, replyMarkup?: BaleInlineKeyboard): Promise<boolean> => {
    if (messageId === null || !bale.editMessageText) return false;
    if (text === lastText && !replyMarkup) return true;
    try {
      await bale.editMessageText({ chatId, messageId, text, replyMarkup });
      lastText = text;
      lastEditAt = Date.now();
      return true;
    } catch {
      return false;
    }
  };

  return {
    start(initialText: string) {
      return enqueue(async () => {
        sendTyping();
        try {
          const sent = await bale.sendMessage({ chatId, replyToMessageId, text: initialText });
          messageId = sent.message_id;
          lastText = initialText;
          lastEditAt = Date.now();
        } catch (err) {
          console.error("[bale] live.start failed:", (err as Error).message);
        }
      });
    },

    updateStatus(statusText: string) {
      return enqueue(async () => {
        sendTyping();
        if (messageId === null) {
          try {
            const sent = await bale.sendMessage({ chatId, replyToMessageId, text: statusText });
            messageId = sent.message_id;
            lastText = statusText;
            lastEditAt = Date.now();
          } catch {
            // ignore transient status error
          }
          return;
        }
        await editSafe(statusText);
      });
    },

    updateStream(accumulatedText: string) {
      const trimmed = accumulatedText.trim();
      if (!trimmed || !bale.editMessageText) return Promise.resolve();
      const now = Date.now();
      if (now - lastEditAt < streamIntervalMs && trimmed.length - lastText.length < 180) {
        return Promise.resolve();
      }
      const preview =
        trimmed.length > MAX_MESSAGE_CHARS - 10
          ? `${trimmed.slice(0, MAX_MESSAGE_CHARS - 12).trimEnd()}… ▍`
          : `${trimmed} ▍`;
      lastEditAt = now;
      return enqueue(async () => {
        if (messageId === null) return;
        await editSafe(preview);
      });
    },

    finish(finalText: string, replyMarkup?: BaleInlineKeyboard) {
      return enqueue(async () => {
        const parts = splitLongText(finalText);
        if (messageId !== null && bale.editMessageText) {
          const firstMarkup = parts.length === 1 ? replyMarkup : undefined;
          const editedFirst = await editSafe(parts[0], firstMarkup);
          if (editedFirst) {
            for (let i = 1; i < parts.length; i += 1) {
              const isLast = i === parts.length - 1;
              await bale.sendMessage({
                chatId,
                text: parts[i],
                ...(isLast && replyMarkup ? { replyMarkup } : {}),
              });
            }
            return;
          }
        }
        await bale.sendMessage({
          chatId,
          replyToMessageId,
          text: finalText,
          replyMarkup,
        });
      });
    },

    fail(errorText: string) {
      return enqueue(async () => {
        const edited = await editSafe(errorText);
        if (!edited) {
          await bale.sendMessage({ chatId, replyToMessageId, text: errorText });
        }
      });
    },
  };
}

export async function runLiveBaleAssistant(
  deps: Pick<BaleHandlerDeps, "sources">,
  input: { ctx: WorkspaceCtx; canWrite?: boolean; conversationId?: string; transcript: UIMessage[]; inlineImages: Map<string, string>; progress?: AssistantProgress },
): Promise<AssistantTurnOutput> {
  await input.progress?.onStatus?.("🔌 در حال آماده‌سازی حافظه و ابزارها...");
  const [memoryPrompt, skillPrompt, mcp] = await Promise.all([
    loadActiveMemoryPrompt(input.ctx),
    optionalContext(buildSkillIndexPrompt(input.ctx), ""),
    optionalContext(loadWorkspaceMcpTools(input.ctx), { tools: {}, close: async () => {} }),
  ]);
  const extraPrompt = [memoryPrompt, skillPrompt].filter(Boolean).join("\n\n");
  try {
    await input.progress?.onStatus?.("🧠 در حال بررسی و نگارش پاسخ...");
    const agent = createAssistant(
      input.ctx,
      deps.sources,
      "/bale",
      false,
      extraPrompt,
      mcp.tools,
      input.inlineImages.size > 0 ? "vision" : "agent",
      input.conversationId,
      undefined,
      undefined,
      input.canWrite ?? true,
    );
    const modelMessages = await convertToModelMessages(forModel(input.transcript, input.inlineImages));
    const stream = await agent.stream({ messages: modelMessages });

    let accumulatedText = "";
    for await (const chunk of stream.fullStream) {
      if (chunk.type === "tool-call") {
        await input.progress?.onStatus?.(describeToolStep(chunk.toolName));
      } else if (chunk.type === "text-delta") {
        accumulatedText += chunk.text;
        await input.progress?.onTextDelta?.(accumulatedText);
      } else if (chunk.type === "error") {
        throw chunk.error instanceof Error ? chunk.error : new Error(String(chunk.error));
      }
    }

    const steps = await stream.steps;
    const finalText = accumulatedText.trim() || (await stream.text).trim() || "انجام شد.";

    const channelSources: FeedSource[] = [];
    const proposals: AssistantTurnOutput["proposals"] = [];
    const memorySuggestions: AssistantTurnOutput["memorySuggestions"] = [];

    for (const step of steps) {
      for (const toolResult of step.toolResults) {
        if (toolResult.toolName === "channel_feed" || toolResult.toolName === "read_channel_post") {
          channelSources.push(...feedSources(toolResult.output));
        }
        const output = toolResult.output as Record<string, unknown> | null | undefined;
        if (!output || typeof output !== "object") continue;
        if (
          (toolResult.toolName === "import_portfolio_file" || toolResult.toolName === "propose_trades") &&
          typeof output.proposalId === "string" &&
          typeof output.title === "string" &&
          typeof output.link === "string"
        ) {
          proposals.push({ proposalId: output.proposalId, title: output.title, link: output.link });
        }
        if (
          toolResult.toolName === "suggest_memory" &&
          output.status === "pending" &&
          typeof output.memoryId === "string" &&
          typeof output.content === "string"
        ) {
          memorySuggestions.push({ memoryId: output.memoryId, content: output.content });
        }
      }
    }

    return {
      text: finalText,
      ...(channelSources.length ? { channelSources } : {}),
      proposals,
      memorySuggestions,
    };
  } finally {
    await mcp.close();
  }
}

const BALE_BOT_COMMANDS: BaleBotCommand[] = [
  { command: "menu", description: "منوی اصلی و دسترسی سریع" },
  { command: "portfolio", description: "وضعیت سریع سبد و سود/زیان" },
  { command: "digest", description: "خلاصهٔ پیام‌های کانال‌ها" },
  { command: "today", description: "کانتکست کانال روی پیام‌های امروز" },
  { command: "cut", description: "خط برش کانال از همین لحظه" },
  { command: "branches", description: "شاخه‌های آزمایشی What-If" },
  { command: "proposals", description: "پیشنهادهای در انتظار تأیید" },
  { command: "chats", description: "انتخاب و ادامهٔ گفتگوها" },
  { command: "new", description: "شروع گفتگوی تازه" },
];

function buildMainMenu(appBaseUrl?: string): { text: string; replyMarkup: BaleInlineKeyboard } {
  const base = appBaseUrl?.replace(/\/+$/, "");
  const rows: BaleInlineButton[][] = [
    [
      { text: "📊 وضعیت سبد", callback_data: "cmd:portfolio" },
      { text: "🗞 خلاصهٔ کانال‌ها", callback_data: "cmd:digest" },
    ],
    [
      { text: "🎛 بازهٔ کانال‌ها", callback_data: "cmd:cursor_menu" },
      { text: "🌳 شاخه‌های What-If", callback_data: "cmd:branches" },
    ],
    [
      { text: "📋 پیشنهادها", callback_data: "cmd:proposals" },
      { text: "💬 گفتگوها", callback_data: "cmd:chats" },
    ],
    [
      { text: "➕ گفتگوی تازه", callback_data: "cmd:new" },
      ...(base ? [{ text: "🌐 باز کردن وب‌اپ", url: `${base}/assistant` }] : []),
    ],
  ];
  return {
    text: "👋 منوی اصلی دستیار بورس:\nمی‌توانید مستقیم پیام متنی، ویس، اسکرین‌شات یا اکسل بفرستید یا از دکمه‌های زیر استفاده کنید.",
    replyMarkup: { inline_keyboard: rows },
  };
}

function buildActionKeyboard(output: AssistantTurnOutput, appBaseUrl?: string): BaleInlineKeyboard {
  const base = appBaseUrl?.replace(/\/+$/, "");
  const rows: BaleInlineButton[][] = [];
  for (const proposal of output.proposals) {
    rows.push([
      { text: `✅ تأیید: ${proposal.title.slice(0, 24)}`, callback_data: `prop:approve:${proposal.proposalId}` },
      { text: "❌ رد", callback_data: `prop:reject:${proposal.proposalId}` },
    ]);
    if (base) {
      rows.push([{ text: "🔗 بازبینی پیشنهاد در وب", url: `${base}${proposal.link}` }]);
    }
  }
  for (const memory of output.memorySuggestions) {
    rows.push([
      { text: "💾 ذخیره در حافظه", callback_data: `mem:approve:${memory.memoryId}` },
      { text: "🙈 نادیده بگیر", callback_data: `mem:dismiss:${memory.memoryId}` },
    ]);
  }
  rows.push([
    { text: "➕ گفتگوی تازه", callback_data: "cmd:new" },
    { text: "🗞 کانال‌ها", callback_data: "cmd:digest" },
    { text: "🏠 منو", callback_data: "cmd:menu" },
  ]);
  return { inline_keyboard: rows };
}

async function renderPortfolioView(ctx: WorkspaceCtx, sources: MarketSources): Promise<{ text: string; replyMarkup: BaleInlineKeyboard }> {
  const accounts = await listAccounts(ctx);
  const replyMarkup: BaleInlineKeyboard = {
    inline_keyboard: [
      [
        { text: "🔄 بروزرسانی", callback_data: "cmd:portfolio" },
        { text: "📋 پیشنهادها", callback_data: "cmd:proposals" },
      ],
      [{ text: "🏠 منوی اصلی", callback_data: "cmd:menu" }],
    ],
  };
  if (accounts.length === 0) {
    return {
      text: "هنوز حساب کارگزاری ثبت نشده است. از وب‌اپ یا با ارسال اسکرین‌شات/اکسل پرتفوی می‌توانید شروع کنید.",
      replyMarkup,
    };
  }
  const overview = await portfolioOverview(
    ctx,
    sources,
    accounts.map((a) => a.id),
  );
  const topRows = overview.rows.slice(0, 6).map((r) => {
    const val = r.marketValueRial !== null ? formatToman(r.marketValueRial) : "قیمت نامشخص";
    const pctNum = r.unrealizedPnlRial !== null && r.costRial > 0n ? (Number(r.unrealizedPnlRial) / Number(r.costRial)) * 100 : null;
    const pct = pctNum !== null ? ` (${pctNum >= 0 ? "+" : ""}${pctNum.toFixed(1).replace(".", "٫")}٪)` : "";
    return `• ${r.symbol}: ${val}${pct}`;
  });
  const totalPnl = overview.totals.unrealizedPnlRial;
  const pnlSign = totalPnl >= 0n ? "+" : "";
  const lines = [
    "📊 وضعیت سریع سبد شما:",
    `• ارزش کل: ${formatToman(overview.totals.netWorthRial)}`,
    `• ارزش سهام: ${formatToman(overview.totals.marketValueRial)}`,
    `• ماندهٔ نقد: ${formatToman(overview.totals.cashRial)}`,
    `• سود/زیان تحقق‌نیافته: ${pnlSign}${formatToman(totalPnl)}`,
    ...(topRows.length > 0 ? ["", "بزرگ‌ترین دارایی‌ها:", ...topRows] : []),
  ];
  return { text: lines.join("\n"), replyMarkup };
}

async function renderDigestView(ctx: WorkspaceCtx): Promise<{ text: string; replyMarkup: BaleInlineKeyboard }> {
  const [cursor, items] = await Promise.all([getContextCursor(ctx), listActiveChannelItems(ctx)]);
  const modeLabel =
    cursor.mode === "today"
      ? "فقط امروز"
      : cursor.mode === "since"
        ? "از خط برش"
        : `${cursor.windowDays.toLocaleString("fa-IR")} روز اخیر`;
  const focusLabel = cursor.focusFilter ? ` · تمرکز: ${cursor.focusFilter}` : "";
  const replyMarkup: BaleInlineKeyboard = {
    inline_keyboard: [
      [
        { text: `${cursor.mode === "today" ? "• " : ""}📅 فقط امروز`, callback_data: "cursor:today" },
        { text: `${cursor.mode === "since" ? "• " : ""}✂️ خط برش از الان`, callback_data: "cursor:cut" },
      ],
      [
        { text: `${cursor.mode === "window" && cursor.windowDays === 3 ? "• " : ""}📆 ۳ روز`, callback_data: "cursor:window:3" },
        { text: `${cursor.mode === "window" && cursor.windowDays === 7 ? "• " : ""}📆 ۷ روز`, callback_data: "cursor:window:7" },
      ],
      [
        { text: "🔄 بروزرسانی", callback_data: "cmd:digest" },
        { text: "🏠 منو", callback_data: "cmd:menu" },
      ],
    ],
  };
  if (items.length === 0) {
    return {
      text: `🗞 خلاصهٔ کانال‌ها (${modeLabel}${focusLabel}):\nدر این بازه پیام تحلیلی یا سیگنالی ثبت نشده است.`,
      replyMarkup,
    };
  }
  const lines = items.slice(0, 12).map((item) => {
    const sym = item.primarySymbol ? `[${item.primarySymbol}] ` : "";
    return `• (${ITEM_KIND_LABELS[item.kind]}) ${sym}${item.summary} — ${item.sourceName}`;
  });
  return {
    text: `🗞 خلاصهٔ کانال‌ها (${items.length.toLocaleString("fa-IR")} مورد · ${modeLabel}${focusLabel}):\n\n${lines.join("\n")}`,
    replyMarkup,
  };
}

async function renderCursorMenuView(ctx: WorkspaceCtx): Promise<{ text: string; replyMarkup: BaleInlineKeyboard }> {
  const cursor = await getContextCursor(ctx);
  const modeLabel =
    cursor.mode === "today"
      ? "فقط پیام‌های امروز"
      : cursor.mode === "since"
        ? "از خط برش گذاشته‌شده"
        : `${cursor.windowDays.toLocaleString("fa-IR")} روز اخیر`;
  const rows: BaleInlineButton[][] = [
    [
      { text: `${cursor.mode === "today" ? "✅ " : ""}📅 فقط امروز`, callback_data: "cursor:today" },
      { text: `${cursor.mode === "since" ? "✅ " : ""}✂️ خط برش از الان`, callback_data: "cursor:cut" },
    ],
    [
      { text: `${cursor.mode === "window" && cursor.windowDays === 3 ? "✅ " : ""}📆 ۳ روز اخیر`, callback_data: "cursor:window:3" },
      { text: `${cursor.mode === "window" && cursor.windowDays === 7 ? "✅ " : ""}📆 ۷ روز اخیر`, callback_data: "cursor:window:7" },
      { text: `${cursor.mode === "window" && cursor.windowDays === 30 ? "✅ " : ""}📆 ۳۰ روز`, callback_data: "cursor:window:30" },
    ],
    ...(cursor.focusFilter ? [[{ text: `🧹 حذف تمرکز (${cursor.focusFilter})`, callback_data: "cursor:focus_off" }]] : []),
    [
      { text: "🗞 مشاهدهٔ خلاصه", callback_data: "cmd:digest" },
      { text: "🏠 منوی اصلی", callback_data: "cmd:menu" },
    ],
  ];
  return {
    text: `🎛 تنظیم بازهٔ پیام‌های کانال:\n• حالت فعلی: ${modeLabel}\n• فیلتر تمرکز: ${cursor.focusFilter ?? "همهٔ نمادها و کانال‌ها"}\n\nبرای تمرکز روی یک سهم خاص هم می‌توانید بنویسید: /focus فولاد`,
    replyMarkup: { inline_keyboard: rows },
  };
}

async function renderBranchesView(ctx: WorkspaceCtx, sources: MarketSources): Promise<{ text: string; replyMarkup: BaleInlineKeyboard }> {
  const dash = await channelsDashboard(ctx, sources);
  const replyMarkup: BaleInlineKeyboard = {
    inline_keyboard: [
      [
        { text: "🔄 بروزرسانی", callback_data: "cmd:branches" },
        { text: "🗞 خلاصهٔ کانال‌ها", callback_data: "cmd:digest" },
      ],
      [{ text: "🏠 منوی اصلی", callback_data: "cmd:menu" }],
    ],
  };
  if (dash.branches.length === 0) {
    return {
      text: "هنوز شاخهٔ آزمایشی (What-If) نساخته‌اید. از صفحهٔ «کانال‌ها و شاخه‌ها» در وب یک شاخه بسازید.",
      replyMarkup,
    };
  }
  const lines = dash.branches.map((b) => {
    const sign = b.evaluation.alphaVsDoNothingPercent >= 0 ? "+" : "";
    return `🌿 ${b.name}: ${formatToman(b.evaluation.netWorthRial)} (بازده ${b.evaluation.returnPercent.toLocaleString("fa-IR")}٪ | نسبت به دست‌نخورده: ${sign}${b.evaluation.alphaVsDoNothingPercent.toLocaleString("fa-IR")}٪)`;
  });
  return {
    text: `🌳 شاخه‌های آزمایشی (سبد اصلی main: ${formatToman(dash.mainNetWorthRial)}):\n\n${lines.join("\n")}`,
    replyMarkup,
  };
}

async function renderProposalsView(ctx: WorkspaceCtx): Promise<{ text: string; replyMarkup: BaleInlineKeyboard }> {
  const pending = (await listProposals(ctx)).filter((item) => item.status === "pending").slice(0, 8);
  const watches=(await pendingWatches(ctx)).slice(0,8);
  if (pending.length === 0&&!watches.length) {
    return {
      text: "هیچ پیشنهادی در انتظار تأیید نیست.",
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "🔄 بروزرسانی", callback_data: "cmd:proposals" },
            { text: "🏠 منوی اصلی", callback_data: "cmd:menu" },
          ],
        ],
      },
    };
  }
  return {
    text: `📋 پیشنهادهای در انتظار تأیید (${(pending.length+watches.length).toLocaleString("fa-IR")} مورد):`,
    replyMarkup: {
      inline_keyboard: [
        ...watches.map(w=>[{text:"بازبینی "+w.summary.split("\n")[0].slice(0,42),callback_data:"watch:view:"+w.id}]),
        ...pending.map((item) => [
          { text: `✅ ${item.title.slice(0, 26)}`, callback_data: `prop:approve:${item.id}` },
          { text: "❌ رد", callback_data: `prop:reject:${item.id}` },
        ]),
        [{ text: "🏠 منوی اصلی", callback_data: "cmd:menu" }],
      ],
    },
  };
}

async function renderChatsView(
  memberCtx: WorkspaceCtx & { userId: string },
  activeConversationId: string | null,
): Promise<{ text: string; replyMarkup: BaleInlineKeyboard }> {
  const list = await listConversations(memberCtx, 10);
  if (list.length === 0) {
    return {
      text: "هنوز گفتگویی ندارید؛ پیام بفرستید یا گفتگوی تازه بسازید.",
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "➕ گفتگوی تازه", callback_data: "cmd:new" },
            { text: "🏠 منوی اصلی", callback_data: "cmd:menu" },
          ],
        ],
      },
    };
  }
  return {
    text: "💬 کدام گفتگو ادامه پیدا کند؟",
    replyMarkup: {
      inline_keyboard: [
        ...list.map((item) => [
          {
            text: `${item.id === activeConversationId ? "• " : ""}${item.originChannel === "web" ? "[وب] " : "[بله] "}${item.title ?? "گفتگوی بی‌نام"}`,
            callback_data: `chat:${item.id}`,
          },
        ]),
        [
          { text: "➕ گفتگوی تازه", callback_data: "cmd:new" },
          { text: "🏠 منوی اصلی", callback_data: "cmd:menu" },
        ],
      ],
    },
  };
}

async function handleCallback(deps: BaleHandlerDeps, query: BaleCallbackQuery) {
  const baleUserId = String(query.from.id);
  const link = await getLinkByBaleUser(deps.db, baleUserId);
  if (!link) {
    await deps.bale.answerCallbackQuery(query.id, "حساب شما متصل نیست.");
    return;
  }
  const chatId = query.message ? String(query.message.chat.id) : link.baleChatId;
  const messageId = query.message?.message_id;
  const data = query.data ?? "";
  const ctx: WorkspaceCtx = { db: deps.db, organizationId: link.organizationId, userId: link.userId };
  const memberCtx = { ...ctx, userId: link.userId };

  if (data.startsWith("cmd:") || data.startsWith("cursor:")) {
    const respondView = async (view: { text: string; replyMarkup?: BaleInlineKeyboard }, toast: string) => {
      await deps.bale.answerCallbackQuery(query.id, toast);
      if (messageId && deps.bale.editMessageText) {
        try {
          await deps.bale.editMessageText({ chatId, messageId, text: view.text, replyMarkup: view.replyMarkup });
          return;
        } catch {
          // Fall back to sending a fresh message if the original message cannot be edited.
        }
      }
      await deps.bale.sendMessage({ chatId, text: view.text, replyMarkup: view.replyMarkup });
    };

    try {
      if (data === "cmd:menu") {
        await respondView(buildMainMenu(deps.appBaseUrl), "منوی اصلی");
        return;
      }
      if (data === "cmd:portfolio") {
        await respondView(await renderPortfolioView(ctx, deps.sources), "وضعیت سبد به‌روز شد");
        return;
      }
      if (data === "cmd:digest") {
        await respondView(await renderDigestView(ctx), "خلاصهٔ کانال‌ها");
        return;
      }
      if (data === "cmd:cursor_menu") {
        await respondView(await renderCursorMenuView(ctx), "تنظیم بازهٔ کانال‌ها");
        return;
      }
      if (data === "cmd:branches") {
        await respondView(await renderBranchesView(ctx, deps.sources), "شاخه‌های آزمایشی");
        return;
      }
      if (data === "cmd:proposals" && chatId===link.baleChatId) {
        await respondView(await renderProposalsView(ctx), "پیشنهادهای باز");
        return;
      }
      if (data === "cmd:chats") {
        await respondView(await renderChatsView(memberCtx, link.activeConversationId), "فهرست گفتگوها");
        return;
      }
      if (data === "cmd:new") {
        await setActiveConversation(deps.db, link.id, null);
        await deps.bale.answerCallbackQuery(query.id, "آمادهٔ گفتگوی تازه");
        await deps.bale.sendMessage({
          chatId,
          text: "✨ آمادهٔ گفتگوی تازه هستم؛ پیام بعدی شما (متن، ویس یا اسکرین‌شات) گفتگوی جدید را می‌سازد.",
          replyMarkup: { inline_keyboard: [[{ text: "🏠 منوی اصلی", callback_data: "cmd:menu" }]] },
        });
        return;
      }
      if (data === "cursor:today") {
        await updateContextCursor(ctx, { mode: "today" });
        await respondView(await renderDigestView(ctx), "بازه روی «فقط امروز» تنظیم شد");
        return;
      }
      if (data === "cursor:cut") {
        await updateContextCursor(ctx, { mode: "since", cutAt: new Date() });
        await respondView(await renderDigestView(ctx), "✂️ خط برش از الان گذاشته شد");
        return;
      }
      if (data.startsWith("cursor:window:")) {
        const days = Math.max(1, Math.min(30, Number(data.slice("cursor:window:".length)) || 7));
        await updateContextCursor(ctx, { mode: "window", windowDays: days });
        await respondView(await renderDigestView(ctx), `بازه روی ${days.toLocaleString("fa-IR")} روز اخیر تنظیم شد`);
        return;
      }
      if (data === "cursor:focus_off") {
        await updateContextCursor(ctx, { focusFilter: null });
        await respondView(await renderCursorMenuView(ctx), "فیلتر تمرکز برداشته شد");
        return;
      }
    } catch (error) {
      await deps.bale.answerCallbackQuery(query.id, "اجرا نشد.");
      await deps.bale.sendMessage({ chatId, text: `⚠️ ${(error as Error).message}` });
      return;
    }
  }

  if (data.startsWith("chat:")) {
    const conversationId = data.slice(5);
    try {
      const conv = await getConversation(memberCtx, conversationId);
      await setActiveConversation(deps.db, link.id, conv.id);
      await deps.bale.answerCallbackQuery(query.id, "گفتگو انتخاب شد.");
      await deps.bale.sendMessage({
        chatId,
        text: `گفتگوی فعال روی «${conv.title ?? "گفتگوی بی‌نام"}» قرار گرفت. پیام بعدی در همین گفتگو ادامه پیدا می‌کند.`,
      });
    } catch {
      await deps.bale.answerCallbackQuery(query.id, "این گفتگو پیدا نشد.");
    }
    return;
  }

  if(data.startsWith("watch:")){
    const [,action,id]=data.split(":");
    if(chatId!==link.baleChatId||!roleCan(link.role,{proposal:["approve"],portfolio:["write"]})){
      await deps.bale.answerCallbackQuery(query.id,"فقط در حساب شخصی مجاز است.");return;
    }
    if(action==="view"){
      const proposal=(await pendingWatches(ctx)).find(p=>p.id===id);
      if(!proposal){await deps.bale.answerCallbackQuery(query.id,"پیشنهاد در دسترس نیست.");return;}
      await deps.bale.answerCallbackQuery(query.id,"بازبینی پیشنهاد پایش");
      await deps.bale.sendMessage({chatId,text:proposal.summary+"\nمهلت تأیید "+proposal.expiresAt.toLocaleString("fa-IR",{timeZone:"Asia/Tehran"}),replyMarkup:{inline_keyboard:[[
       {text:"تأیید پایش",callback_data:"watch:approve:"+id},{text:"رد پیشنهاد",callback_data:"watch:reject:"+id}
      ]]}});
      return;
    }
    if(action!=="approve"&&action!=="reject"){await deps.bale.answerCallbackQuery(query.id,"عملیات ناشناخته");return;}
    const result=await decideWatch(ctx,id,action).catch(()=>"unavailable");
    await deps.bale.answerCallbackQuery(query.id,decisionLabels[result]);
    if(messageId)await deps.bale.editMessageReplyMarkup({chatId,messageId});
    await deps.bale.sendMessage({chatId,text:decisionLabels[result]});
    return;
  }
  if (data.startsWith("prop:")) {
    const [, action, proposalId] = data.split(":");
    if (!roleCan(link.role, { proposal: ["approve"] })) {
      await deps.bale.answerCallbackQuery(query.id, "مجوز تأیید یا رد پیشنهاد را ندارید.");
      return;
    }
    try {
      if (action === "approve") {
        await approveProposal(ctx, deps.sources, proposalId);
        await deps.bale.answerCallbackQuery(query.id, "پیشنهاد تأیید و ثبت شد.");
        if (messageId) await deps.bale.editMessageReplyMarkup({ chatId, messageId });
        await deps.bale.sendMessage({ chatId, text: "✅ پیشنهاد تأیید شد و در دفتر کل ثبت گردید." });
      } else if (action === "reject") {
        await rejectProposal(ctx, proposalId);
        await deps.bale.answerCallbackQuery(query.id, "پیشنهاد رد شد.");
        if (messageId) await deps.bale.editMessageReplyMarkup({ chatId, messageId });
        await deps.bale.sendMessage({ chatId, text: "❌ پیشنهاد رد شد." });
      }
    } catch (error) {
      const msg = (error as Error).message || "اجرای پیشنهاد ناموفق بود.";
      await deps.bale.answerCallbackQuery(query.id, "اجرا نشد.");
      await deps.bale.sendMessage({ chatId, text: `⚠️ پیشنهاد اعمال نشد: ${msg}` });
    }
    return;
  }

  if (data.startsWith("mem:")) {
    const [, action, memoryId] = data.split(":");
    if (!roleCan(link.role, { portfolio: ["write"] })) {
      await deps.bale.answerCallbackQuery(query.id, "مجوز تغییر حافظه را ندارید.");
      return;
    }
    try {
      const decision = action === "approve" ? "approve" : "dismiss";
      await decideMemory(ctx, memoryId, decision);
      await deps.bale.answerCallbackQuery(query.id, decision === "approve" ? "ذخیره شد." : "رد شد.");
      if (messageId) await deps.bale.editMessageReplyMarkup({ chatId, messageId });
      await deps.bale.sendMessage({
        chatId,
        text: decision === "approve" ? "💾 نکته در حافظهٔ فعال دستیار ذخیره شد." : "پیشنهاد حافظه رد شد.",
      });
    } catch (error) {
      await deps.bale.answerCallbackQuery(query.id, (error as Error).message || "انجام نشد.");
    }
    return;
  }

  if (data.startsWith("bradd:")) {
    const [, branchId, itemId] = data.split(":");
    if (!roleCan(link.role, { portfolio: ["write"] })) {
      await deps.bale.answerCallbackQuery(query.id, "مجوز تغییر شاخه را ندارید.");
      return;
    }
    try {
      const [item] = await deps.db.select().from(channelItem).where(eq(channelItem.id, itemId));
      if (!item || item.organizationId !== link.organizationId || !item.primarySymbol) {
        await deps.bale.answerCallbackQuery(query.id, "سیگنال پیدا نشد.");
        return;
      }
      const side = item.kind === "signal_sell" ? "sell" : "buy";
      const created = await applySignalToBranch(ctx, deps.sources, {
        branchId,
        channelItemId: item.id,
        side,
        symbol: item.primarySymbol,
        insCode: item.primaryInsCode,
        priceRial: item.entryPriceRial,
      });
      await deps.bale.answerCallbackQuery(query.id, "روی شاخه ثبت شد.");
      await deps.bale.sendMessage({
        chatId,
        text: `🌿 ${side === "buy" ? "خرید" : "فروش"} مجازی ${created.quantity.toLocaleString("fa-IR")} سهم ${created.symbol} روی شاخه ثبت شد.`,
      });
    } catch (error) {
      await deps.bale.answerCallbackQuery(query.id, "اجرا نشد.");
      await deps.bale.sendMessage({ chatId, text: `⚠️ ${(error as Error).message}` });
    }
  }
}

async function handleMessage(deps: BaleHandlerDeps, message: BaleMessage) {
  if (!message.from) return;
  const baleUserId = String(message.from.id);
  const chatId = String(message.chat.id);
  const rawText = (message.text ?? message.caption ?? "").trim();

  // Linking command: /start <CODE> or /link <CODE>
  const linkMatch = /^\/(?:start|link)\s+([a-zA-Z0-9]{6,12})$/i.exec(rawText);
  if (linkMatch) {
    try {
      await redeemLinkCode(deps.db, {
        code: linkMatch[1],
        baleUserId,
        baleChatId: chatId,
        baleUsername: message.from.username ?? null,
      });
      const menu = buildMainMenu(deps.appBaseUrl);
      await deps.bale.sendMessage({
        chatId,
        replyToMessageId: message.message_id,
        text: "✅ حساب بله با موفقیت به دستیار بورس متصل شد.\n\nمی‌توانید متن، ویس، اسکرین‌شات پرتفوی/معامله یا اکسل مفید بفرستید یا از دکمه‌های زیر استفاده کنید:",
        replyMarkup: menu.replyMarkup,
      });
    } catch (error) {
      await deps.bale.sendMessage({ chatId, replyToMessageId: message.message_id, text: `❌ ${(error as Error).message}` });
    }
    return;
  }

  const link = await getLinkByBaleUser(deps.db, baleUserId);
  if (!link) {
    await deps.bale.sendMessage({
      chatId,
      replyToMessageId: message.message_id,
      text: "این بات شخصی است و حساب بلهٔ شما هنوز متصل نشده است.\nاز صفحهٔ «دستیار» در وب یک کد اتصال یک‌بارمصرف بگیرید و به شکل `/start CODE` بفرستید.",
    });
    return;
  }

  const ctx: WorkspaceCtx = { db: deps.db, organizationId: link.organizationId, userId: link.userId };
  const memberCtx = { ...ctx, userId: link.userId };

  if (rawText === "/start" || rawText === "/menu" || rawText === "/help") {
    const menu = buildMainMenu(deps.appBaseUrl);
    await deps.bale.sendMessage({ chatId, text: menu.text, replyMarkup: menu.replyMarkup });
    return;
  }

  if (rawText === "/portfolio") {
    const view = await renderPortfolioView(ctx, deps.sources);
    await deps.bale.sendMessage({ chatId, text: view.text, replyMarkup: view.replyMarkup });
    return;
  }

  if (/^\/bind(?:\s|$)/i.test(rawText)) {
    await deps.bale.sendMessage({
      chatId,
      replyToMessageId: message.message_id,
      text: "دستور `/bind` را باید داخل **گروه خصوصی اینباکس بله** بفرستید (نه پی‌وی بات).\nیک گروه خصوصی در بله بسازید، بات را عضو و مدیر کنید و داخل همان گروه `/bind CODE` را بفرستید.\n\n💡 برای ثبت سریع یک پیام کانال مستقیم از همین پی‌وی هم می‌توانید با `/save متن پیام` بفرستید.",
    });
    return;
  }

  const saveMatch = /^\/(?:save|channel)(?:\s+([\s\S]+))?$/i.exec(rawText);
  if (saveMatch) {
    const saveText = (saveMatch[1] ?? "").trim();
    const savePhoto = message.photo?.at(-1);
    const saveAudio = message.voice ?? message.audio;
    if (!saveText && !savePhoto && !saveAudio && !message.document) {
      await deps.bale.sendMessage({
        chatId,
        replyToMessageId: message.message_id,
        text: "بعد از `/save` متن پیام کانال (یا عکس/ویس با کپشن `/save`) را بفرستید تا در فید کانال‌ها ثبت شود.",
      });
      return;
    }
    const storagePut = deps.storagePut ?? ((file) => fileStorage().put(file));
    const extractor = deps.extractSignal ?? extractChannelSignal;
    let media: { bytes: Uint8Array; mediaType: string; fileName?: string } | undefined;
    let uploadMedia: (() => Promise<{ key: string }>) | undefined;
    let mediaType: string | null = null;
    try {
      if (savePhoto) {
        const file = await deps.bale.downloadFile(savePhoto.file_id, { fileName: "channel-photo.jpg", mediaType: "image/jpeg" });
        uploadMedia = () => storagePut({ workspaceId: link.organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes });
        media = { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName };
        mediaType = file.mediaType;
      } else if (saveAudio) {
        const file = await deps.bale.downloadFile(saveAudio.file_id, { fileName: "channel-voice.ogg", mediaType: saveAudio.mime_type ?? "audio/ogg" });
        uploadMedia = () => storagePut({ workspaceId: link.organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes });
        media = { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName };
        mediaType = file.mediaType;
      } else if (message.document) {
        const file = await deps.bale.downloadFile(message.document.file_id, { fileName: message.document.file_name, mediaType: message.document.mime_type });
        uploadMedia = () => storagePut({ workspaceId: link.organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes });
        if (file.mediaType.startsWith("image/") || file.mediaType === "application/pdf" || file.mediaType.startsWith("audio/")) {
          media = { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName };
        }
        mediaType = file.mediaType;
      }
      const source = extractForwardSource({ ...message, text: saveText, caption: saveText });
      const dedupeKey = makeDedupeKey({
        forwardChatId: message.forward_from_chat?.id ?? message.forward_from?.id,
        forwardMessageId: message.forward_from_message_id,
        text: saveText,
        mediaBytes: media?.bytes,
      });
      const extracted = await extractor({ text: saveText || undefined, media });
      const ingested = await ingestChannelItem(ctx, deps.sources, {
        dedupeKey,
        source,
        kind: extracted.kind,
        symbols: extracted.symbols,
        primarySymbol: extracted.primarySymbol,
        picks: extracted.picks,
        summary: extracted.summary,
        rawText: appendAudioTranscript(saveText, extracted.transcript),
        uploadMedia,
        mediaType,
        entryPriceRial: extracted.entryPriceRial ? BigInt(Math.round(extracted.entryPriceRial)) : null,
        targetPriceRial: extracted.targetPriceRial ? BigInt(Math.round(extracted.targetPriceRial)) : null,
        stopLossRial: extracted.stopLossRial ? BigInt(Math.round(extracted.stopLossRial)) : null,
        publishedAt: new Date(),
      });
      const sym = ingested.item.primarySymbol ? `[${ingested.item.primarySymbol}] ` : "";
      await deps.bale.sendMessage({
        chatId,
        replyToMessageId: message.message_id,
        text: ingested.duplicate
          ? `ℹ️ این پیام قبلاً از منبع «${ingested.sourceName}» ثبت شده بود.`
          : `✅ در فید کانال‌ها ثبت شد (${ITEM_KIND_LABELS[extracted.kind]}):\n${sym}${extracted.summary}\nمنبع: ${ingested.sourceName}`,
      });
    } catch (error) {
      await deps.bale.sendMessage({
        chatId,
        replyToMessageId: message.message_id,
        text: `⚠️ ثبت پیام کانال انجام نشد: ${(error as Error).message}`,
      });
    }
    return;
  }

  if (rawText === "/new") {
    await setActiveConversation(deps.db, link.id, null);
    await deps.bale.sendMessage({
      chatId,
      text: "✨ آمادهٔ گفتگوی تازه هستم؛ پیام بعدی شما گفتگوی جدید را می‌سازد.",
      replyMarkup: { inline_keyboard: [[{ text: "🏠 منوی اصلی", callback_data: "cmd:menu" }]] },
    });
    return;
  }

  if (rawText === "/chats") {
    const view = await renderChatsView(memberCtx, link.activeConversationId);
    await deps.bale.sendMessage({ chatId, text: view.text, replyMarkup: view.replyMarkup });
    return;
  }

  if (rawText === "/proposals" && chatId===link.baleChatId) {
    const view = await renderProposalsView(ctx);
    await deps.bale.sendMessage({ chatId, text: view.text, replyMarkup: view.replyMarkup });
    return;
  }

  if (rawText === "/today") {
    await updateContextCursor(ctx, { mode: "today" });
    await deps.bale.sendMessage({
      chatId,
      text: "✅ کانتکست فید کانال روی «فقط پیام‌های امروز» تنظیم شد.",
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "🗞 مشاهدهٔ خلاصه", callback_data: "cmd:digest" },
            { text: "🎛 تنظیم بازه", callback_data: "cmd:cursor_menu" },
          ],
        ],
      },
    });
    return;
  }

  if (rawText === "/cut" || rawText === "/since") {
    await updateContextCursor(ctx, { mode: "since", cutAt: new Date() });
    await deps.bale.sendMessage({
      chatId,
      text: "✂️ خط برش گذاشته شد؛ از این لحظه به بعد فقط پیام‌های جدید کانال در کانتکست دستیار می‌آیند.",
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "🗞 مشاهدهٔ خلاصه", callback_data: "cmd:digest" },
            { text: "📅 برگشت به امروز", callback_data: "cursor:today" },
          ],
        ],
      },
    });
    return;
  }

  const windowMatch = /^\/window\s+(\d{1,2})d?$/i.exec(rawText);
  if (windowMatch) {
    const days = Math.max(1, Math.min(30, Number(windowMatch[1])));
    await updateContextCursor(ctx, { mode: "window", windowDays: days });
    await deps.bale.sendMessage({
      chatId,
      text: `✅ بازهٔ کانتکست فید کانال روی ${days.toLocaleString("fa-IR")} روز اخیر تنظیم شد.`,
      replyMarkup: {
        inline_keyboard: [
          [
            { text: "🗞 مشاهدهٔ خلاصه", callback_data: "cmd:digest" },
            { text: "🎛 تنظیم بازه", callback_data: "cmd:cursor_menu" },
          ],
        ],
      },
    });
    return;
  }

  const focusMatch = /^\/focus(?:\s+(.+))?$/i.exec(rawText);
  if (focusMatch) {
    const arg = focusMatch[1]?.trim();
    if (!arg || arg.toLowerCase() === "off" || arg === "همه") {
      await updateContextCursor(ctx, { focusFilter: null });
      await deps.bale.sendMessage({
        chatId,
        text: "✅ فیلتر تمرکز برداشته شد؛ همهٔ نمادها و کانال‌های بازهٔ فعال دیده می‌شوند.",
        replyMarkup: { inline_keyboard: [[{ text: "🗞 مشاهدهٔ خلاصه", callback_data: "cmd:digest" }]] },
      });
    } else {
      await updateContextCursor(ctx, { focusFilter: arg });
      await deps.bale.sendMessage({
        chatId,
        text: `🎯 تمرکز فید کانال روی «${arg}» تنظیم شد.`,
        replyMarkup: {
          inline_keyboard: [
            [
              { text: "🗞 مشاهدهٔ خلاصه", callback_data: "cmd:digest" },
              { text: "🧹 حذف تمرکز", callback_data: "cursor:focus_off" },
            ],
          ],
        },
      });
    }
    return;
  }

  if (rawText === "/digest") {
    const view = await renderDigestView(ctx);
    await deps.bale.sendMessage({ chatId, text: view.text, replyMarkup: view.replyMarkup });
    return;
  }

  if (rawText === "/branches") {
    const view = await renderBranchesView(ctx, deps.sources);
    await deps.bale.sendMessage({ chatId, text: view.text, replyMarkup: view.replyMarkup });
    return;
  }

  const photo = message.photo?.at(-1);
  const audio = message.voice ?? message.audio;
  const isAudioDocument = Boolean(
    message.document &&
      ((message.document.mime_type?.startsWith("audio/") ?? false) ||
        /\.(?:ogg|oga|opus|mp3|m4a|wav|webm)$/i.test(message.document.file_name ?? "")),
  );
  if (!rawText && !photo && !message.document && !audio) {
    console.log(`[bale] ignored unsupported message keys=${Object.keys(message).join(",")}`);
    return;
  }

  const initialStatus = audio || isAudioDocument
    ? "🎙️ پیام صوتی دریافت شد؛ در حال دانلود..."
    : photo
      ? "🖼️ تصویر دریافت شد؛ در حال دانلود..."
      : message.document
        ? "📎 فایل دریافت شد؛ در حال دانلود..."
        : "⏳ پیام دریافت شد؛ در حال بررسی...";

  const live = createLiveMessageTracker(deps.bale, chatId, message.message_id, {
    streamEditIntervalMs: deps.streamEditIntervalMs,
  });
  await live.start(initialStatus);

  // Check if an existing shared conversation is active (new conversations are created lazily after media/input succeeds)
  let conversationId = link.activeConversationId;
  if (conversationId) {
    const exists = await getConversation(memberCtx, conversationId).catch(() => null);
    if (!exists) conversationId = null;
  }

  const storagePut = deps.storagePut ?? ((file) => fileStorage().put(file));
  const audioReader = deps.understandAudio ?? understandBaleAudio;
  const parts: UIMessage["parts"] = [];
  const inlineImages = new Map<string, string>();
  let userText = rawText;

  try {
    // Handle photo (highest resolution)
    if (photo) {
      const file = await deps.bale.downloadFile(photo.file_id, { fileName: "screenshot.jpg", mediaType: "image/jpeg" });
      const stored = await storagePut({
        workspaceId: link.organizationId,
        fileName: file.fileName,
        contentType: file.mediaType,
        body: file.bytes,
      });
      const url = `/api/files/${stored.key}`;
      inlineImages.set(url, `data:${file.mediaType};base64,${Buffer.from(file.bytes).toString("base64")}`);
      parts.push({ type: "file", mediaType: file.mediaType, filename: file.fileName, url });
      if (!userText) userText = "این تصویر را بررسی کن.";
      await live.updateStatus("🖼️ تصویر ذخیره شد؛ در حال تحلیل...");
    }

    // Handle document (Excel, image, or audio sent as document by Bale web)
    if (message.document) {
      const file = await deps.bale.downloadFile(message.document.file_id, {
        fileName: message.document.file_name,
        mediaType: message.document.mime_type,
      });
      const stored = await storagePut({
        workspaceId: link.organizationId,
        fileName: file.fileName,
        contentType: file.mediaType,
        body: file.bytes,
      });
      const url = `/api/files/${stored.key}`;
      parts.push({ type: "file", mediaType: file.mediaType, filename: file.fileName, url });
      if (isAudioDocument || file.mediaType.startsWith("audio/")) {
        await live.updateStatus("🎙️ در حال شنیدن و درک پیام صوتی...");
        const understood = await audioReader(file.bytes, file.mediaType, rawText || undefined);
        userText = rawText ? `${rawText}\n\n[پیام صوتی]: ${understood}` : understood;
        await live.updateStatus("🧠 پیام صوتی شنیده شد؛ در حال آماده‌سازی پاسخ...");
      } else {
        if (isInlineModelType(file.mediaType)) {
          inlineImages.set(url, `data:${file.mediaType};base64,${Buffer.from(file.bytes).toString("base64")}`);
        }
        if (!userText) userText = "این فایل را بخوان.";
        await live.updateStatus("📎 فایل ذخیره شد؛ در حال بررسی...");
      }
    }

    // Handle voice / audio natively via multimodal model (no separate STT pipeline)
    if (audio) {
      const file = await deps.bale.downloadFile(audio.file_id, {
        fileName: "voice.ogg",
        mediaType: audio.mime_type ?? "audio/ogg",
      });
      const stored = await storagePut({
        workspaceId: link.organizationId,
        fileName: file.fileName,
        contentType: file.mediaType,
        body: file.bytes,
      });
      parts.push({ type: "file", mediaType: file.mediaType, filename: file.fileName, url: `/api/files/${stored.key}` });
      await live.updateStatus("🎙️ در حال شنیدن و درک پیام صوتی...");
      const understood = await audioReader(file.bytes, file.mediaType, rawText || undefined);
      userText = rawText ? `${rawText}\n\n[پیام صوتی]: ${understood}` : understood;
      await live.updateStatus("🧠 پیام صوتی شنیده شد؛ در حال آماده‌سازی پاسخ...");
    }

    if (!userText && parts.length === 0) return;
    const replyText = (message.reply_to_message?.text ?? message.reply_to_message?.caption ?? "").trim();
    const replyPrefix = replyText
      ? `[در پاسخ به پیام قبلی]:\n${replyText.length > 1500 ? `${replyText.slice(0, 1500)}…` : replyText}\n\n`
      : "";
    const titleSourceText = userText;
    if (userText || replyPrefix) {
      parts.push({ type: "text", text: `${replyPrefix}${userText}`.trim() });
    }

    const userMessage: UIMessage = { id: crypto.randomUUID(), role: "user", parts };
    let history: UIMessage[] = [];
    if (conversationId) {
      history = await loadMessages(memberCtx, conversationId);
    } else {
      const titleMsg: UIMessage = titleSourceText
        ? { id: userMessage.id, role: "user", parts: [{ type: "text", text: titleSourceText }] }
        : userMessage;
      const provisionalTitle = provisionalTitleFrom(titleMsg) ?? "گفتگوی تازه";
      const created = await createConversation(memberCtx, "bale", { title: provisionalTitle });
      conversationId = created.id;
      await setActiveConversation(deps.db, link.id, conversationId);
      const newConversationId = conversationId;
      void generateConversationTitle(titleMsg).then((aiTitle) => {
        if (aiTitle && aiTitle !== provisionalTitle) {
          return updateConversationTitle(memberCtx, newConversationId, aiTitle).catch(() => {});
        }
      });
    }
    await saveMessages(memberCtx, conversationId, [userMessage], "bale");

    // Keep report tables out of saved messages and subsequent turns.
    let turn = userMessage;
    let reportUrl = codalReplyUrl(replyText);
    let symbol = replyText.match(/گزارش جدید کدال — ([^\n]+)/)?.[1]?.trim() ?? "";
    const tracking = toLatinDigits(replyText).match(/کد پیگیری: (\d+)/)?.[1];
    if (!reportUrl && symbol && tracking) {
      const [alert] = await deps.db.select().from(codalAlert).where(and(
        eq(codalAlert.organizationId, link.organizationId), eq(codalAlert.tracingNo, tracking),
      )).limit(1);
      reportUrl = codalReplyUrl(alert?.url ?? "");
      symbol = alert?.symbol ?? symbol;
    }
    const reportRows: BaleInlineButton[][] = [];
    if (reportUrl) {
      await live.updateStatus("📊 در حال خواندن جدول‌ها، صفحات فرعی و پیوست‌های کدال...");
      const result = await loadCodalReport(reportUrl, symbol);
      await live.updateStatus("📊 " + result.pages.length + " صفحه فرعی و " + result.documents.length + " فایل PDF خوانده شد. در حال تحلیل...");
      reportRows.push(...result.buttons);
      turn = { ...userMessage, parts: [...parts, { type: "text", text: result.context }] };
    }
    const transcript = [...history, turn];
    const run = deps.runAssistant ?? ((input) => runLiveBaleAssistant(deps, input));
    const reply = await run({
      ctx,
      canWrite: roleCan(link.role, { portfolio: ["write"] }),
      conversationId,
      transcript,
      inlineImages,
      progress: {
        onStatus: (status) => live.updateStatus(status),
        onTextDelta: (text) => live.updateStream(text),
      },
    });
    const assistantMessage: UIMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      metadata: reply.channelSources ? { channelSources: reply.channelSources } : undefined,
      parts: [{ type: "text", text: reply.text }],
    };
    await saveMessages(memberCtx, conversationId, [assistantMessage], "bale");

    const base = deps.appBaseUrl?.replace(/\/+$/, "");
    const proposalLinks =
      base && reply.proposals.length > 0
        ? `\n\n${reply.proposals.map((p) => `🔗 بازبینی در وب: ${base}${p.link}`).join("\n")}`
        : "";
    const formatted = formatMarkdownForBale(baleCitations(reply.text, reply.channelSources ?? [], base), base);
    const keyboard = buildActionKeyboard(reply, deps.appBaseUrl);
    keyboard.inline_keyboard.unshift(...reportRows);
    await live.finish(`${formatted}${proposalLinks}`, keyboard);
  } catch (error) {
    console.error("[bale] assistant turn failed:", (error as Error).message);
    await live.fail("⚠️ دستیار نتوانست پاسخ بدهد. لطفاً دوباره امتحان کنید.");
  }
}

async function handleChannelPost(deps: BaleHandlerDeps, post: BaleMessage) {
  const chatId = String(post.chat.id);
  const rawText = (post.text ?? post.caption ?? "").trim();

  const bindMatch = /^\/bind\s+([a-zA-Z0-9]{6,12})$/i.exec(rawText);
  if (bindMatch) {
    try {
      const bound = await bindInboxChannelByCode(deps.db, {
        code: bindMatch[1],
        baleChatId: chatId,
        title: post.chat.title ?? `کانال ${chatId}`,
        username: post.chat.username ?? null,
        platform: "bale",
      });
      await deps.bale.sendMessage({
        chatId,
        text: `✅ گروه/کانال «${bound.title}» به‌عنوان اینباکس تحلیلی بله متصل شد. از الان پیام‌های فورواردشده (متن، عکس، ویس، فایل) خودکار خوانده و دسته‌بندی می‌شوند.`,
      });
    } catch (error) {
      await deps.bale.sendMessage({ chatId, text: `❌ ${(error as Error).message}` });
    }
    return;
  }

  const inbox = await getInboxChannelByChatId(deps.db, chatId, "bale");
  if (!inbox) return;

  const ctx: WorkspaceCtx = { db: deps.db, organizationId: inbox.organizationId, userId: inbox.linkedBy };
  const storagePut = deps.storagePut ?? ((file) => fileStorage().put(file));
  const extractor = deps.extractSignal ?? extractChannelSignal;

  let media: { bytes: Uint8Array; mediaType: string; fileName?: string } | undefined;
  let uploadMedia: (() => Promise<{ key: string }>) | undefined;
  let mediaType: string | null = null;

  const photo = post.photo?.at(-1);
  const audio = post.voice ?? post.audio;
  try {
    if (photo) {
      const file = await deps.bale.downloadFile(photo.file_id, { fileName: "channel-photo.jpg", mediaType: "image/jpeg" });
      uploadMedia = () => storagePut({ workspaceId: inbox.organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes });
      media = { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName };
      mediaType = file.mediaType;
    } else if (audio) {
      const file = await deps.bale.downloadFile(audio.file_id, { fileName: "channel-voice.ogg", mediaType: audio.mime_type ?? "audio/ogg" });
      uploadMedia = () => storagePut({ workspaceId: inbox.organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes });
      media = { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName };
      mediaType = file.mediaType;
    } else if (post.document) {
      const file = await deps.bale.downloadFile(post.document.file_id, { fileName: post.document.file_name, mediaType: post.document.mime_type });
      uploadMedia = () => storagePut({ workspaceId: inbox.organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes });
      if (file.mediaType.startsWith("image/") || file.mediaType === "application/pdf" || file.mediaType.startsWith("audio/")) {
        media = { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName };
      }
      mediaType = file.mediaType;
    }
  } catch (error) {
    if (!rawText) throw error;
    console.warn("[bale] channel media download failed, falling back to caption-only ingestion:", (error as Error).message);
  }

  if (!rawText && !media) return;

  const source = extractForwardSource(post);
  const dedupeKey = makeDedupeKey({
    forwardChatId: post.forward_from_chat?.id ?? post.forward_from?.id,
    forwardMessageId: post.forward_from_message_id,
    text: rawText,
    mediaBytes: media?.bytes,
  });

  const extracted = await extractor({ text: rawText || undefined, media });
  const ingested = await ingestChannelItem(ctx, deps.sources, {
    dedupeKey,
    source,
    postUrl: postLink("bale", post.forward_from_chat?.username, post.forward_from_message_id, post.forward_date),
    inboxUrl: postLink("bale", post.chat.username, post.message_id, post.date),
    kind: extracted.kind,
    symbols: extracted.symbols,
    primarySymbol: extracted.primarySymbol,
    picks: extracted.picks,
    summary: extracted.summary,
    rawText: appendAudioTranscript(rawText, extracted.transcript),
    uploadMedia,
    mediaType,
    entryPriceRial: extracted.entryPriceRial ? BigInt(Math.round(extracted.entryPriceRial)) : null,
    targetPriceRial: extracted.targetPriceRial ? BigInt(Math.round(extracted.targetPriceRial)) : null,
    stopLossRial: extracted.stopLossRial ? BigInt(Math.round(extracted.stopLossRial)) : null,
    // Bale copies the original post timestamp into `post.date` on forwards; use inbox receive time so /today and /cut include newly forwarded items.
    publishedAt: new Date(),
  });

  await notifyChannelSignalOnBale({
    db: deps.db,
    bale: deps.bale,
    organizationId: inbox.organizationId,
    itemId: ingested.item.id,
    kind: extracted.kind,
    primarySymbol: ingested.item.primarySymbol,
    summary: extracted.summary,
    sourceName: ingested.sourceName,
    overlappingHoldings: ingested.overlappingHoldings,
    pickCount: ingested.pickCount,
    duplicate: ingested.duplicate,
    appBaseUrl: deps.appBaseUrl,
    postUrl: ingested.item.postUrl,
  });
}

/** Routes a single Bale Update (message, channel_post, or callback_query). */
export async function handleBaleUpdate(deps: BaleHandlerDeps, update: BaleUpdate) {
  if (update.callback_query) {
    await handleCallback(deps, update.callback_query);
    return;
  }
  if (update.channel_post) {
    await handleChannelPost(deps, update.channel_post);
    return;
  }
  if (update.message) {
    // Bale bots receive inbox feeds from private groups ("group"/"supergroup") as well as channel updates.
    const chatType = update.message.chat.type;
    if (chatType === "channel" || chatType === "group" || chatType === "supergroup") {
      await handleChannelPost(deps, update.message);
      return;
    }
    await handleMessage(deps, update.message);
  }
}

/** Long-polling loop run inside `src/worker/index.ts` when BALE_BOT_TOKEN is configured. */
export async function startBalePolling(deps: BaleHandlerDeps, signal: AbortSignal) {
  let offset: number | undefined;
  let backoffMs = 2_000;
  await deps.bale.setMyCommands?.(BALE_BOT_COMMANDS).catch((err) => {
    console.warn("[bale] setMyCommands skipped:", (err as Error).message);
  });
  console.log("[bale] long polling started");
  while (!signal.aborted) {
    try {
      const updates = await deps.bale.getUpdates(offset, 25);
      backoffMs = 2_000;
      for (const update of updates) {
        offset = update.update_id + 1;
        const kind = update.channel_post ? "channel_post" : update.callback_query ? "callback_query" : update.message ? "message" : "unknown";
        const msg = update.channel_post ?? update.message;
        const chat = msg?.chat ?? update.callback_query?.message?.chat;
        const keys = msg ? Object.keys(msg).join(",") : "";
        console.log(`[bale] update #${update.update_id} kind=${kind} chatType=${chat?.type ?? "?"} chatId=${chat?.id ?? "?"}${keys ? ` keys=${keys}` : ""}`);
        await handleBaleUpdate(deps, update).catch((err) =>
          console.error("[bale] update failed:", (err as Error).message),
        );
      }
    } catch (error) {
      if (signal.aborted) break;
      console.error("[bale] polling error:", (error as Error).message);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 30_000);
    }
  }
  console.log("[bale] long polling stopped");
}
