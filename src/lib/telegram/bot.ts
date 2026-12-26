import type { Db } from "@/db/types";
import type { BaleClient } from "@/lib/bale/client";
import { notifyChannelSignalOnBale } from "@/lib/channels/alerts";
import { ITEM_KIND_LABELS, extractForwardSource, type ExtractedForwardSource } from "@/lib/channels/engine";
import { appendAudioTranscript, extractChannelSignal, type ExtractedChannelSignal } from "@/lib/channels/extract";
import { postLink } from "@/lib/channels/post-links";
import {
  bindInboxChannelByCode,
  getInboxChannelByChatId,
  ingestChannelItem,
  makeDedupeKey,
} from "@/lib/channels/service";
import type { MarketSources } from "@/lib/market/sources";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { fileStorage } from "@/lib/storage";

import type { TelegramChat, TelegramClient, TelegramMessage, TelegramUpdate } from "./client";

export type TelegramHandlerDeps = {
  db: Db;
  telegram: TelegramClient;
  bale?: BaleClient;
  sources: MarketSources;
  appBaseUrl?: string;
  storagePut?: (input: { workspaceId: string; fileName: string; contentType: string; body: Uint8Array }) => Promise<{ key: string }>;
  extractSignal?: (input: { text?: string; media?: { bytes: Uint8Array; mediaType: string; fileName?: string } }) => Promise<ExtractedChannelSignal>;
};

export type TelegramExtractedOrigin = {
  source: ExtractedForwardSource;
  dedupeKey?: string;
  postUrl: string | null;
};

function chatDisplayName(chat: TelegramChat, fallbackPrefix: string): string {
  const full = [chat.first_name, chat.last_name].filter(Boolean).join(" ").trim();
  return (chat.title || full || (chat.username ? `@${chat.username}` : `${fallbackPrefix} ${chat.id}`)).trim();
}

/** Extracts exact original channel/chat/user metadata and permalink from a Telegram message or forwarded channel post. */
export function extractTelegramOrigin(post: TelegramMessage): TelegramExtractedOrigin {
  const origin = post.forward_origin;
  if (origin?.type === "channel" && origin.chat) {
    const chat = origin.chat;
    return {
      source: {
        externalKey: `tg:${chat.id}`,
        name: chatDisplayName(chat, "کانال"),
        username: chat.username ?? null,
        origin: "telegram_copy",
      },
      dedupeKey: origin.message_id ? `tg:${chat.id}:${origin.message_id}` : undefined,
      postUrl: postLink("tg", chat.username, origin.message_id),
    };
  }

  if (origin?.type === "chat" && origin.sender_chat) {
    const chat = origin.sender_chat;
    return {
      source: {
        externalKey: `tg:${chat.id}`,
        name: chatDisplayName(chat, "گروه"),
        username: chat.username ?? null,
        origin: "telegram_copy",
      },
      postUrl: null,
    };
  }

  if (origin?.type === "user" && origin.sender_user) {
    const u = origin.sender_user;
    const full = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
    return {
      source: {
        externalKey: `tg:${u.id}`,
        name: full || (u.username ? `@${u.username}` : `کاربر ${u.id}`),
        username: u.username ?? null,
        origin: "telegram_copy",
      },
      postUrl: null,
    };
  }

  if (origin?.type === "hidden_user" && origin.sender_user_name) {
    const name = origin.sender_user_name.trim();
    return {
      source: {
        externalKey: `tg_name:${name.toLowerCase()}`,
        name,
        username: null,
        origin: "telegram_copy",
      },
      postUrl: null,
    };
  }

  if (post.forward_from_chat) {
    const chat = post.forward_from_chat;
    return {
      source: {
        externalKey: `tg:${chat.id}`,
        name: chatDisplayName(chat, "کانال"),
        username: chat.username ?? null,
        origin: "telegram_copy",
      },
      dedupeKey: post.forward_from_message_id ? `tg:${chat.id}:${post.forward_from_message_id}` : undefined,
      postUrl: postLink("tg", chat.username, post.forward_from_message_id),
    };
  }

  if (post.forward_from) {
    const u = post.forward_from;
    const full = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
    return {
      source: {
        externalKey: `tg:${u.id}`,
        name: full || (u.username ? `@${u.username}` : `کاربر ${u.id}`),
        username: u.username ?? null,
        origin: "telegram_copy",
      },
      postUrl: null,
    };
  }

  // Non-forwarded post (e.g. copy-pasted from a forward-protected channel): prefer explicit #src or @handle in text.
  const rawText = (post.text ?? post.caption ?? "").trim();
  if (rawText) {
    const fromText = extractForwardSource({ text: rawText });
    if (fromText.origin === "telegram_copy") {
      return {
        source: fromText,
        postUrl: null,
      };
    }
  }

  const chat = post.chat;
  return {
    source: {
      externalKey: `tg:${chat.id}`,
      name: chatDisplayName(chat, "کانال"),
      username: chat.username ?? null,
      origin: "telegram_copy",
    },
    dedupeKey: `tg:${chat.id}:${post.message_id}`,
    postUrl: postLink("tg", chat.username, post.message_id),
  };
}

async function downloadSupportedMedia(
  deps: TelegramHandlerDeps,
  organizationId: string,
  post: TelegramMessage,
): Promise<{
  media?: { bytes: Uint8Array; mediaType: string; fileName?: string };
  uploadMedia?: () => Promise<{ key: string }>;
  mediaType: string | null;
}> {
  const storagePut = deps.storagePut ?? ((file) => fileStorage().put(file));
  const photo = post.photo?.at(-1);
  const audio = post.voice ?? post.audio;

  if (photo) {
    const file = await deps.telegram.downloadFile(photo.file_id, {
      fileName: "telegram-photo.jpg",
      mediaType: "image/jpeg",
    });
    return {
      media: { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName },
      uploadMedia: () => storagePut({ workspaceId: organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes }),
      mediaType: file.mediaType,
    };
  }

  if (audio) {
    const file = await deps.telegram.downloadFile(audio.file_id, {
      fileName: audio.file_name || "telegram-voice.ogg",
      mediaType: audio.mime_type ?? "audio/ogg",
    });
    return {
      media: { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName },
      uploadMedia: () => storagePut({ workspaceId: organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes }),
      mediaType: file.mediaType,
    };
  }

  if (post.document) {
    const file = await deps.telegram.downloadFile(post.document.file_id, {
      fileName: post.document.file_name,
      mediaType: post.document.mime_type,
    });
    const isReadable =
      file.mediaType.startsWith("image/") || file.mediaType === "application/pdf" || file.mediaType.startsWith("audio/");
    return {
      ...(isReadable ? { media: { bytes: file.bytes, mediaType: file.mediaType, fileName: file.fileName } } : {}),
      uploadMedia: () => storagePut({ workspaceId: organizationId, fileName: file.fileName, contentType: file.mediaType, body: file.bytes }),
      mediaType: file.mediaType,
    };
  }

  return { mediaType: null };
}

/** Handles one Telegram Bot API Update (private channel post, group post, or direct PV forward). */
export async function handleTelegramUpdate(deps: TelegramHandlerDeps, update: TelegramUpdate) {
  const post = update.channel_post ?? update.message;
  if (!post?.chat) return;

  const chatId = String(post.chat.id);
  const isPrivate = post.chat.type === "private";
  const rawText = (post.text ?? post.caption ?? "").trim();

  // Bind command: `/bind CODE` anywhere (channel, group, PV) or `/start CODE` in PV
  const bindMatch = isPrivate
    ? /^\/(?:bind|start)\s+([a-zA-Z0-9]{6,12})$/i.exec(rawText)
    : /^\/bind\s+([a-zA-Z0-9]{6,12})$/i.exec(rawText);

  if (bindMatch) {
    try {
      const bound = await bindInboxChannelByCode(deps.db, {
        code: bindMatch[1],
        baleChatId: chatId,
        title: chatDisplayName(post.chat, isPrivate ? "پی‌وی تلگرام" : "کانال تلگرام"),
        username: post.chat.username ?? null,
        platform: "telegram",
      });
      await deps.telegram.sendMessage({
        chatId,
        ...(isPrivate ? { replyToMessageId: post.message_id } : {}),
        text: `✅ «${bound.title}» به‌عنوان اینباکس تلگرام متصل شد.\nاز الان هر پستی که اینجا فوروارد کنید (متن، عکس، ویس، PDF) با مبدأ دقیق کانال ثبت می‌شود و هشدار سیگنال‌ها در بله ارسال می‌گردد.`,
      });
    } catch (error) {
      await deps.telegram.sendMessage({
        chatId,
        ...(isPrivate ? { replyToMessageId: post.message_id } : {}),
        text: `❌ ${(error as Error).message}`,
      });
    }
    return;
  }

  if (isPrivate && (rawText === "/start" || rawText === "/help")) {
    await deps.telegram.sendMessage({
      chatId,
      replyToMessageId: post.message_id,
      text: "👋 این بات اینباکس تلگرام «دستیار بورس» است.\n\nاز صفحهٔ «کانال‌ها و شاخه‌ها» در وب یک کد اتصال بگیرید و:\n• یا بات را ادمین کانال خصوصی خودتان کنید و داخل کانال `/bind CODE` بفرستید،\n• یا همین‌جا در پی‌وی `/bind CODE` بفرستید و پست‌ها را مستقیم فوروارد کنید.",
    });
    return;
  }

  const inbox = await getInboxChannelByChatId(deps.db, chatId, "telegram");
  if (!inbox) {
    if (isPrivate) {
      await deps.telegram.sendMessage({
        chatId,
        replyToMessageId: post.message_id,
        text: "این چت هنوز به دستیار بورس متصل نشده است. از صفحهٔ «کانال‌ها» کد اتصال بگیرید و `/bind CODE` بفرستید.",
      });
    }
    return;
  }

  const ctx: WorkspaceCtx = { db: deps.db, organizationId: inbox.organizationId, userId: inbox.linkedBy };
  const extractor = deps.extractSignal ?? extractChannelSignal;

  let media: { bytes: Uint8Array; mediaType: string; fileName?: string } | undefined;
  let uploadMedia: (() => Promise<{ key: string }>) | undefined;
  let mediaType: string | null = null;
  try {
    const downloaded = await downloadSupportedMedia(deps, inbox.organizationId, post);
    media = downloaded.media;
    uploadMedia = downloaded.uploadMedia;
    mediaType = downloaded.mediaType;
  } catch (error) {
    if (!rawText) throw error;
    console.warn("[telegram] media download failed, falling back to caption-only ingestion:", (error as Error).message);
  }
  if (!rawText && !media) return;

  const origin = extractTelegramOrigin(post);
  const dedupeKey =
    origin.dedupeKey ??
    makeDedupeKey({
      text: `${origin.source.externalKey}:${rawText}`,
      mediaBytes: media?.bytes,
    });

  const extracted = await extractor({ text: rawText || undefined, media });
  const ingested = await ingestChannelItem(ctx, deps.sources, {
    dedupeKey,
    source: origin.source,
    postUrl: origin.postUrl,
    inboxUrl: postLink("tg", post.chat.username, post.message_id),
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
    publishedAt: new Date(),
  });

  if (deps.bale) {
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

  // Keep private inbox channels quiet; reply concisely only in direct PV forwards.
  if (isPrivate) {
    const sym = ingested.item.primarySymbol ? `[${ingested.item.primarySymbol}] ` : "";
    await deps.telegram
      .sendMessage({
        chatId,
        replyToMessageId: post.message_id,
        text: ingested.duplicate
          ? `ℹ️ این پست قبلاً از «${ingested.sourceName}» ثبت شده بود.`
          : `✅ ثبت شد (${ITEM_KIND_LABELS[extracted.kind]}): ${sym}${extracted.summary}\nمنبع: ${ingested.sourceName}`,
      })
      .catch(() => {});
  }
}

/** Resilient long-polling loop run inside `src/worker/index.ts` when TELEGRAM_BOT_TOKEN is configured. */
export async function startTelegramPolling(
  deps: TelegramHandlerDeps,
  signal: AbortSignal,
  options?: { proxyLabel?: string },
) {
  let offset: number | undefined;
  let backoffMs = 2_000;
  let consecutiveFailures = 0;

  const via = options?.proxyLabel ? ` via proxy ${options.proxyLabel}` : " (direct)";
  console.log(`[telegram] long polling started${via}`);

  while (!signal.aborted) {
    try {
      const updates = await deps.telegram.getUpdates(offset, 25);
      if (consecutiveFailures > 0) {
        console.log(`[telegram] connection restored after ${consecutiveFailures} failed attempt(s)`);
        consecutiveFailures = 0;
      }
      backoffMs = 2_000;

      for (const update of updates) {
        offset = update.update_id + 1;
        const kind = update.channel_post ? "channel_post" : update.message ? "message" : "unknown";
        const msg = update.channel_post ?? update.message;
        console.log(
          `[telegram] update #${update.update_id} kind=${kind} chatType=${msg?.chat.type ?? "?"} chatId=${msg?.chat.id ?? "?"}`,
        );
        await handleTelegramUpdate(deps, update).catch((err) =>
          console.error("[telegram] update failed:", (err as Error).message),
        );
      }
    } catch (error) {
      if (signal.aborted) break;
      consecutiveFailures++;
      if (consecutiveFailures === 1 || consecutiveFailures % 5 === 0) {
        console.warn(
          `[telegram] polling unavailable (attempt ${consecutiveFailures}, Bale fallback unaffected): ${(error as Error).message}`,
        );
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, backoffMs);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
      backoffMs = Math.min(backoffMs * 2, 60_000);
    }
  }

  await deps.telegram.close?.().catch(() => {});
  console.log("[telegram] long polling stopped");
}
