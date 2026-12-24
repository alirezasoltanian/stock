export type BaleInlineButton = {
  text: string;
  callback_data?: string;
  url?: string;
};

export type BaleInlineKeyboard = {
  inline_keyboard: BaleInlineButton[][];
};

export type BaleUser = {
  id: number | string;
  username?: string;
  first_name?: string;
  last_name?: string;
};

export type BaleChat = {
  id: number | string;
  type?: string;
  title?: string;
  username?: string;
};

export type BalePhotoSize = {
  file_id: string;
  file_size?: number;
  width?: number;
  height?: number;
};

export type BaleDocument = {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
};

export type BaleAudio = {
  file_id: string;
  mime_type?: string;
  file_size?: number;
  duration?: number;
};

export type BaleMessage = {
  message_id: number;
  date?: number;
  from?: BaleUser;
  chat: BaleChat;
  text?: string;
  caption?: string;
  photo?: BalePhotoSize[];
  document?: BaleDocument;
  voice?: BaleAudio;
  audio?: BaleAudio;
  reply_to_message?: BaleMessage;
  forward_from?: BaleUser;
  forward_from_chat?: BaleChat;
  forward_from_message_id?: number;
  forward_date?: number;
};

export type BaleCallbackQuery = {
  id: string;
  from: BaleUser;
  message?: BaleMessage;
  data?: string;
};

export type BaleUpdate = {
  update_id: number;
  message?: BaleMessage;
  channel_post?: BaleMessage;
  callback_query?: BaleCallbackQuery;
};

export type DownloadedBaleFile = {
  bytes: Uint8Array;
  fileName: string;
  mediaType: string;
};

export type BaleChatAction = "typing" | "upload_photo" | "upload_document" | "record_voice";

export type BaleBotCommand = {
  command: string;
  description: string;
};

export type BaleClient = {
  getUpdates(offset?: number, timeoutSec?: number): Promise<BaleUpdate[]>;
  sendMessage(input: {
    chatId: string;
    text: string;
    replyMarkup?: BaleInlineKeyboard;
    replyToMessageId?: number;
  }): Promise<{ message_id: number }>;
  editMessageText?(input: {
    chatId: string;
    messageId: number;
    text: string;
    replyMarkup?: BaleInlineKeyboard;
  }): Promise<void>;
  sendChatAction?(input: {
    chatId: string;
    action: BaleChatAction;
  }): Promise<void>;
  setMyCommands?(commands: BaleBotCommand[]): Promise<void>;
  editMessageReplyMarkup(input: {
    chatId: string;
    messageId: number;
    replyMarkup?: BaleInlineKeyboard;
  }): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
  downloadFile(fileId: string, hint?: { fileName?: string; mediaType?: string }): Promise<DownloadedBaleFile>;
};

const BALE_API_BASE = "https://tapi.bale.ai";
export const MAX_MESSAGE_CHARS = 3800;

const GENERIC_BINARY_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream", "application/x-unknown"]);

function normalizeMimeHint(hint?: string | null): string | null {
  if (!hint) return null;
  const base = hint.split(";")[0]?.trim().toLowerCase() ?? "";
  if (GENERIC_BINARY_TYPES.has(base)) return null;
  if (base === "application/x-pdf") return "application/pdf";
  return base;
}

export function inferMediaType(filePath: string, ...hints: Array<string | null | undefined>): string {
  for (const hint of hints) {
    const clean = normalizeMimeHint(hint);
    if (clean) return clean;
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".ogg") || lower.endsWith(".oga") || lower.endsWith(".opus")) return "audio/ogg";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".pdf")) return "application/pdf";
  return "application/octet-stream";
}

export function splitLongText(text: string): string[] {
  if (text.length <= MAX_MESSAGE_CHARS) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > MAX_MESSAGE_CHARS) {
    let cut = rest.lastIndexOf("\n", MAX_MESSAGE_CHARS);
    if (cut < MAX_MESSAGE_CHARS / 2) cut = MAX_MESSAGE_CHARS;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function createBaleClient(
  token: string,
  options?: { baseUrl?: string; fetchFn?: typeof fetch },
): BaleClient {
  const base = (options?.baseUrl ?? BALE_API_BASE).replace(/\/+$/, "");
  const fetchImpl = options?.fetchFn ?? fetch;

  async function call<T>(method: string, body?: Record<string, unknown>, timeoutMs = 45_000): Promise<T> {
    const response = await fetchImpl(`${base}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await response.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    if (!response.ok || !json?.ok) {
      throw new Error(`Bale API ${method} failed (${response.status}): ${json?.description ?? "unknown error"}`);
    }
    return json.result as T;
  }

  return {
    async getUpdates(offset, timeoutSec = 25) {
      return call<BaleUpdate[]>(
        "getUpdates",
        {
          ...(offset !== undefined ? { offset } : {}),
          timeout: timeoutSec,
        },
        (timeoutSec + 15) * 1000,
      );
    },

    async sendMessage({ chatId, text, replyMarkup, replyToMessageId }) {
      const parts = splitLongText(text);
      let last = { message_id: 0 };
      for (const [index, part] of parts.entries()) {
        const isLast = index === parts.length - 1;
        last = await call<{ message_id: number }>("sendMessage", {
          chat_id: chatId,
          text: part,
          ...(index === 0 && replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
          ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      }
      return last;
    },

    async editMessageText({ chatId, messageId, text, replyMarkup }) {
      await call("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    },

    async sendChatAction({ chatId, action }) {
      await call("sendChatAction", { chat_id: chatId, action }, 10_000);
    },

    async setMyCommands(commands) {
      await call("setMyCommands", { commands }, 15_000);
    },

    async editMessageReplyMarkup({ chatId, messageId, replyMarkup }) {
      await call("editMessageReplyMarkup", {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: replyMarkup ?? { inline_keyboard: [] },
      });
    },

    async answerCallbackQuery(callbackQueryId, text) {
      await call("answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
      });
    },

    async downloadFile(fileId, hint) {
      const info = await call<{ file_path?: string }>("getFile", { file_id: fileId });
      if (!info?.file_path) throw new Error("Bale did not return file_path");
      const fileUrl = `${base}/file/bot${token}/${info.file_path.replace(/^\/+/, "")}`;
      const res = await fetchImpl(fileUrl, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`Bale file download failed (${res.status})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const fileName = hint?.fileName || info.file_path.split("/").at(-1) || "attachment";
      const mediaType = inferMediaType(fileName, hint?.mediaType, res.headers.get("content-type"));
      return { bytes, fileName, mediaType };
    },
  };
}
