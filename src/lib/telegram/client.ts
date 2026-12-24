import { ProxyAgent, fetch as undiciFetch } from "undici";

export type TelegramUser = {
  id: number | string;
  username?: string;
  first_name?: string;
  last_name?: string;
};

export type TelegramChat = {
  id: number | string;
  type?: "private" | "group" | "supergroup" | "channel" | string;
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
};

export type TelegramMessageOrigin =
  | {
      type: "channel";
      date: number;
      chat: TelegramChat;
      message_id: number;
      author_signature?: string;
    }
  | {
      type: "chat";
      date: number;
      sender_chat: TelegramChat;
      author_signature?: string;
    }
  | {
      type: "user";
      date: number;
      sender_user: TelegramUser;
    }
  | {
      type: "hidden_user";
      date: number;
      sender_user_name: string;
    };

export type TelegramPhotoSize = {
  file_id: string;
  file_size?: number;
  width?: number;
  height?: number;
};

export type TelegramDocument = {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
};

export type TelegramAudio = {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
  duration?: number;
};

export type TelegramMessage = {
  message_id: number;
  date?: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
  voice?: TelegramAudio;
  audio?: TelegramAudio;
  forward_origin?: TelegramMessageOrigin;
  forward_from?: TelegramUser;
  forward_from_chat?: TelegramChat;
  forward_from_message_id?: number;
  forward_date?: number;
};

export type TelegramUpdate = {
  update_id: number;
  message?: TelegramMessage;
  channel_post?: TelegramMessage;
};

export type DownloadedTelegramFile = {
  bytes: Uint8Array;
  fileName: string;
  mediaType: string;
};

export type TelegramClient = {
  getUpdates(offset?: number, timeoutSec?: number): Promise<TelegramUpdate[]>;
  sendMessage(input: { chatId: string; text: string; replyToMessageId?: number }): Promise<{ message_id: number }>;
  downloadFile(fileId: string, hint?: { fileName?: string; mediaType?: string }): Promise<DownloadedTelegramFile>;
  close?(): Promise<void>;
};

export type TelegramFetchResponse = {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
};

export type TelegramFetchFn = (
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<TelegramFetchResponse>;

const TELEGRAM_API_BASE = "https://api.telegram.org";
const MAX_MESSAGE_CHARS = 3900;
export const MAX_TELEGRAM_FILE_BYTES = 15 * 1024 * 1024;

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

/** Builds an isolated undici ProxyAgent exclusively for Telegram traffic without touching global proxy env vars. */
export function buildScopedProxyAgent(proxyUrl: string): { agent: ProxyAgent; safeLabel: string } {
  let parsed: URL;
  try {
    parsed = new URL(proxyUrl);
  } catch {
    throw new Error("TELEGRAM_PROXY_URL is not a valid URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`TELEGRAM_PROXY_URL must use http:// or https:// (got ${parsed.protocol}).`);
  }

  const origin = `${parsed.protocol}//${parsed.host}`;
  const hasAuth = Boolean(parsed.username || parsed.password);
  const token = hasAuth
    ? `Basic ${Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString("base64")}`
    : undefined;

  const agent = new ProxyAgent(token ? { uri: origin, token } : { uri: origin });
  return { agent, safeLabel: origin };
}

export function createTelegramClient(
  token: string,
  options?: { baseUrl?: string; proxyUrl?: string; fetchFn?: TelegramFetchFn },
): TelegramClient {
  const base = (options?.baseUrl ?? TELEGRAM_API_BASE).replace(/\/+$/, "");
  const proxy = !options?.fetchFn && options?.proxyUrl?.trim() ? buildScopedProxyAgent(options.proxyUrl.trim()) : null;

  const fetchImpl: TelegramFetchFn = options?.fetchFn
    ? options.fetchFn
    : proxy
      ? (url, init) => undiciFetch(url, { ...init, dispatcher: proxy.agent })
      : (url, init) => fetch(url, init);

  async function call<T>(method: string, body?: Record<string, unknown>, timeoutMs = 45_000): Promise<T> {
    const response = await fetchImpl(`${base}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await response.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    if (!response.ok || !json?.ok) {
      throw new Error(`Telegram API ${method} failed (${response.status}): ${json?.description ?? "unknown error"}`);
    }
    return json.result as T;
  }

  return {
    async getUpdates(offset, timeoutSec = 25) {
      return call<TelegramUpdate[]>(
        "getUpdates",
        {
          ...(offset !== undefined ? { offset } : {}),
          timeout: timeoutSec,
          allowed_updates: ["channel_post", "message"],
        },
        (timeoutSec + 15) * 1000,
      );
    },

    async sendMessage({ chatId, text, replyToMessageId }) {
      const clipped = text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…` : text;
      return call<{ message_id: number }>("sendMessage", {
        chat_id: chatId,
        text: clipped,
        ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
      });
    },

    async downloadFile(fileId, hint) {
      const info = await call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
      if (!info?.file_path) throw new Error("Telegram did not return file_path");
      if (info.file_size && info.file_size > MAX_TELEGRAM_FILE_BYTES) {
        throw new Error("Telegram file exceeds maximum allowed size.");
      }
      const fileUrl = `${base}/file/bot${token}/${info.file_path.replace(/^\/+/, "")}`;
      const res = await fetchImpl(fileUrl, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`Telegram file download failed (${res.status})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > MAX_TELEGRAM_FILE_BYTES) {
        throw new Error("Telegram file exceeds maximum allowed size.");
      }
      const fileName = hint?.fileName || info.file_path.split("/").at(-1) || "telegram-attachment";
      const mediaType = inferMediaType(fileName, hint?.mediaType, res.headers.get("content-type"));
      return { bytes, fileName, mediaType };
    },

    async close() {
      await proxy?.agent.close();
    },
  };
}
