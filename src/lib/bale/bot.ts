import { convertToModelMessages, type UIMessage } from "ai";

import type { Db } from "@/db/types";
import { createAssistant } from "@/lib/agent/agent";
import { roleCan } from "@/lib/auth/permissions";
import { forModel } from "@/lib/chat/attachments";
import { createConversation, getConversation, listConversations, loadMessages, saveMessages } from "@/lib/chat/conversations";
import { loadWorkspaceMcpTools } from "@/lib/connectors/service";
import type { MarketSources } from "@/lib/market/sources";
import { decideMemory, loadActiveMemoryPrompt } from "@/lib/memory/service";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { approveProposal, listProposals, rejectProposal } from "@/lib/proposals/service";
import { buildSkillIndexPrompt } from "@/lib/skills/service";
import { fileStorage } from "@/lib/storage";

import type { BaleCallbackQuery, BaleClient, BaleInlineButton, BaleInlineKeyboard, BaleMessage, BaleUpdate } from "./client";
import { getLinkByBaleUser, redeemLinkCode, setActiveConversation } from "./link";
import { understandBaleAudio } from "./media";

export type AssistantTurnOutput = {
  text: string;
  proposals: { proposalId: string; title: string; link: string }[];
  memorySuggestions: { memoryId: string; content: string }[];
};

export type BaleHandlerDeps = {
  db: Db;
  bale: BaleClient;
  sources: MarketSources;
  appBaseUrl?: string;
  storagePut?: (input: { workspaceId: string; fileName: string; contentType: string; body: Uint8Array }) => Promise<{ key: string }>;
  understandAudio?: (bytes: Uint8Array, mediaType: string, caption?: string) => Promise<string>;
  runAssistant?: (input: {
    ctx: WorkspaceCtx;
    transcript: UIMessage[];
    inlineImages: Map<string, string>;
  }) => Promise<AssistantTurnOutput>;
};

export async function runLiveBaleAssistant(
  deps: Pick<BaleHandlerDeps, "sources">,
  input: { ctx: WorkspaceCtx; transcript: UIMessage[]; inlineImages: Map<string, string> },
): Promise<AssistantTurnOutput> {
  const [memoryPrompt, skillPrompt, mcp] = await Promise.all([
    loadActiveMemoryPrompt(input.ctx),
    buildSkillIndexPrompt(input.ctx),
    loadWorkspaceMcpTools(input.ctx),
  ]);
  const extraPrompt = [memoryPrompt, skillPrompt].filter(Boolean).join("\n\n");
  try {
    const agent = createAssistant(input.ctx, deps.sources, "/bale", false, extraPrompt, mcp.tools);
    const modelMessages = await convertToModelMessages(forModel(input.transcript, input.inlineImages));
    const result = await agent.generate({ messages: modelMessages });

    const proposals: AssistantTurnOutput["proposals"] = [];
    const memorySuggestions: AssistantTurnOutput["memorySuggestions"] = [];

    for (const step of result.steps) {
      for (const toolResult of step.toolResults) {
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
      text: result.text.trim() || "انجام شد.",
      proposals,
      memorySuggestions,
    };
  } finally {
    await mcp.close();
  }
}

function buildActionKeyboard(output: AssistantTurnOutput): BaleInlineKeyboard | undefined {
  const rows: BaleInlineButton[][] = [];
  for (const proposal of output.proposals) {
    rows.push([
      { text: `✅ تأیید: ${proposal.title.slice(0, 28)}`, callback_data: `prop:approve:${proposal.proposalId}` },
      { text: "❌ رد", callback_data: `prop:reject:${proposal.proposalId}` },
    ]);
  }
  for (const memory of output.memorySuggestions) {
    rows.push([
      { text: "💾 ذخیره در حافظه", callback_data: `mem:approve:${memory.memoryId}` },
      { text: "🙈 نادیده بگیر", callback_data: `mem:dismiss:${memory.memoryId}` },
    ]);
  }
  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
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
      await deps.bale.sendMessage({
        chatId,
        replyToMessageId: message.message_id,
        text: "✅ حساب بله با موفقیت به دستیار بورس متصل شد.\n\nدستورهای سریع:\n/new — شروع گفتگوی تازه\n/chats — انتخاب و ادامهٔ گفتگوهای وب و بله\n/proposals — پیشنهادهای در انتظار تأیید\n\nمی‌توانید متن، ویس، اسکرین‌شات پرتفوی/معامله یا اکسل مفید بفرستید.",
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

  if (rawText === "/start") {
    await deps.bale.sendMessage({
      chatId,
      text: "حساب شما متصل است. پیام متنی، ویس، اسکرین‌شات یا اکسل بفرستید.\nدستورها: /new · /chats · /proposals",
    });
    return;
  }

  if (rawText === "/new") {
    const created = await createConversation(memberCtx, "bale");
    await setActiveConversation(deps.db, link.id, created.id);
    await deps.bale.sendMessage({ chatId, text: "گفتگوی تازه ساخته شد. پیام بعدی در این گفتگو ثبت می‌شود." });
    return;
  }

  if (rawText === "/chats") {
    const list = await listConversations(memberCtx, 10);
    if (list.length === 0) {
      await deps.bale.sendMessage({ chatId, text: "هنوز گفتگویی ندارید؛ پیام بفرستید یا /new بزنید." });
      return;
    }
    const keyboard: BaleInlineKeyboard = {
      inline_keyboard: list.map((item) => [
        {
          text: `${item.id === link.activeConversationId ? "• " : ""}${item.originChannel === "web" ? "[وب] " : "[بله] "}${item.title ?? "گفتگوی بی‌نام"}`,
          callback_data: `chat:${item.id}`,
        },
      ]),
    };
    await deps.bale.sendMessage({ chatId, text: "کدام گفتگو ادامه پیدا کند؟", replyMarkup: keyboard });
    return;
  }

  if (rawText === "/proposals") {
    const pending = (await listProposals(ctx)).filter((item) => item.status === "pending").slice(0, 8);
    if (pending.length === 0) {
      await deps.bale.sendMessage({ chatId, text: "هیچ پیشنهادی در انتظار تأیید نیست." });
      return;
    }
    const keyboard: BaleInlineKeyboard = {
      inline_keyboard: pending.map((item) => [
        { text: `✅ ${item.title.slice(0, 26)}`, callback_data: `prop:approve:${item.id}` },
        { text: "❌ رد", callback_data: `prop:reject:${item.id}` },
      ]),
    };
    await deps.bale.sendMessage({
      chatId,
      text: `پیشنهادهای در انتظار تأیید (${pending.length.toLocaleString("fa-IR")} مورد):`,
      replyMarkup: keyboard,
    });
    return;
  }

  // Ensure an active shared conversation exists
  let conversationId = link.activeConversationId;
  if (conversationId) {
    const exists = await getConversation(memberCtx, conversationId).catch(() => null);
    if (!exists) conversationId = null;
  }
  if (!conversationId) {
    const created = await createConversation(memberCtx, "bale");
    conversationId = created.id;
    await setActiveConversation(deps.db, link.id, conversationId);
  }

  const storagePut = deps.storagePut ?? ((file) => fileStorage().put(file));
  const audioReader = deps.understandAudio ?? understandBaleAudio;
  const parts: UIMessage["parts"] = [];
  const inlineImages = new Map<string, string>();
  let userText = rawText;

  // Handle photo (highest resolution)
  const photo = message.photo?.at(-1);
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
  }

  // Handle document (Excel or image file)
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
    if (file.mediaType.startsWith("image/")) {
      inlineImages.set(url, `data:${file.mediaType};base64,${Buffer.from(file.bytes).toString("base64")}`);
    }
    parts.push({ type: "file", mediaType: file.mediaType, filename: file.fileName, url });
    if (!userText) userText = "این فایل را بخوان.";
  }

  // Handle voice / audio natively via multimodal model (no separate STT pipeline)
  const audio = message.voice ?? message.audio;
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
    const understood = await audioReader(file.bytes, file.mediaType, rawText || undefined);
    userText = rawText ? `${rawText}\n\n[پیام صوتی]: ${understood}` : understood;
  }

  if (!userText && parts.length === 0) return;
  if (userText) parts.push({ type: "text", text: userText });

  const history = await loadMessages(memberCtx, conversationId);
  const userMessage: UIMessage = { id: crypto.randomUUID(), role: "user", parts };
  const transcript = [...history, userMessage];
  await saveMessages(memberCtx, conversationId, [userMessage], "bale");

  try {
    const run = deps.runAssistant ?? ((input) => runLiveBaleAssistant(deps, input));
    const reply = await run({ ctx, transcript, inlineImages });
    const assistantMessage: UIMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      parts: [{ type: "text", text: reply.text }],
    };
    await saveMessages(memberCtx, conversationId, [assistantMessage], "bale");

    const base = deps.appBaseUrl?.replace(/\/+$/, "");
    const proposalLinks =
      base && reply.proposals.length > 0
        ? `\n\n${reply.proposals.map((p) => `🔗 بازبینی در وب: ${base}${p.link}`).join("\n")}`
        : "";
    await deps.bale.sendMessage({
      chatId,
      replyToMessageId: message.message_id,
      text: `${reply.text}${proposalLinks}`,
      replyMarkup: buildActionKeyboard(reply),
    });
  } catch (error) {
    console.error("[bale] assistant turn failed:", (error as Error).message);
    await deps.bale.sendMessage({
      chatId,
      replyToMessageId: message.message_id,
      text: "دستیار نتوانست پاسخ بدهد. لطفاً دوباره امتحان کنید.",
    });
  }
}

/** Routes a single Bale Update (message or callback_query). Channel posts are reserved for Phase 5. */
export async function handleBaleUpdate(deps: BaleHandlerDeps, update: BaleUpdate) {
  if (update.callback_query) {
    await handleCallback(deps, update.callback_query);
    return;
  }
  if (update.message) {
    await handleMessage(deps, update.message);
  }
}

/** Long-polling loop run inside `src/worker/index.ts` when BALE_BOT_TOKEN is configured. */
export async function startBalePolling(deps: BaleHandlerDeps, signal: AbortSignal) {
  let offset: number | undefined;
  let backoffMs = 2_000;
  console.log("[bale] long polling started");
  while (!signal.aborted) {
    try {
      const updates = await deps.bale.getUpdates(offset, 25);
      backoffMs = 2_000;
      for (const update of updates) {
        offset = update.update_id + 1;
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
