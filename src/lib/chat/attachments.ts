import type { UIMessage } from "ai";

import type { FileStorage } from "@/lib/storage";

export const VISION_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/avif"] as const;
export const PDF_MIME_TYPE = "application/pdf";
export const EXCEL_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const INLINE_MODEL_MIME_TYPES = [...VISION_IMAGE_TYPES, PDF_MIME_TYPE] as const;
export const ACCEPTED_CHAT_MIME_TYPES = [...VISION_IMAGE_TYPES, PDF_MIME_TYPE, EXCEL_MIME_TYPE] as const;

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const FILE_ROUTE = "/api/files/";

const VISION_SET = new Set<string>(VISION_IMAGE_TYPES);
const INLINE_MODEL_SET = new Set<string>(INLINE_MODEL_MIME_TYPES);
const ACCEPTED_SET = new Set<string>(ACCEPTED_CHAT_MIME_TYPES);

const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/avif": "avif",
  [PDF_MIME_TYPE]: "pdf",
  [EXCEL_MIME_TYPE]: "xlsx",
};

type FilePart = Extract<UIMessage["parts"][number], { type: "file" }>;
type Put = (input: { fileName: string; contentType: string; body: Uint8Array }) => ReturnType<FileStorage["put"]>;
type Read = (key: string) => Promise<Uint8Array>;

export function isVisionImageType(mediaType: string): boolean {
  return VISION_SET.has(mediaType.toLowerCase());
}

export function isInlineModelType(mediaType: string): boolean {
  return INLINE_MODEL_SET.has(mediaType.toLowerCase());
}

export function isAcceptedAttachmentType(mediaType: string): boolean {
  return ACCEPTED_SET.has(mediaType.toLowerCase());
}

export function extensionForMime(mediaType: string): string {
  return MIME_EXTENSIONS[mediaType.toLowerCase()] ?? "";
}

export function normalizeAttachmentFilename(filename: string | undefined, mediaType: string): string {
  const base = (filename ?? "").split(/[\\/]/).pop()?.trim() ?? "";
  const ext = extensionForMime(mediaType);
  if (!base) return ext ? `attachment.${ext}` : "attachment";
  const hasExt = /\.[a-zA-Z0-9]{1,8}$/.test(base);
  const full = hasExt || !ext ? base : `${base}.${ext}`;
  return full.slice(0, 180);
}

function hasUnsafeChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/**
 * Validates that a file URL points strictly to our own internal `/api/files/` route
 * (and workspace prefix when provided), preventing SSRF, credential injection, and path traversal.
 */
export function safeFileKeyFromUrl(rawUrl: string, workspaceId?: string): string | null {
  if (!rawUrl || !rawUrl.startsWith(FILE_ROUTE) || rawUrl.startsWith("//")) return null;
  if (hasUnsafeChar(rawUrl)) return null;
  if (/(?:^|\/)\.\.(?:\/|$)|%2e/i.test(rawUrl)) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl, "https://local.invalid");
  } catch {
    return null;
  }
  if (
    parsed.origin !== "https://local.invalid" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !parsed.pathname.startsWith(FILE_ROUTE)
  ) {
    return null;
  }

  let key: string;
  try {
    key = parsed.pathname.slice(FILE_ROUTE.length).split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
  if (!key || key.includes("..") || key.includes("\\") || key.startsWith("/") || key.includes("//")) return null;
  if (workspaceId && !key.startsWith(`${workspaceId}/`)) return null;
  return key;
}

function decodeDataUrl(url: string) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!match) return null;
  return match[2] ? new Uint8Array(Buffer.from(match[3], "base64")) : new TextEncoder().encode(decodeURIComponent(match[3]));
}

export async function storeAttachments(
  message: UIMessage,
  put: Put,
  options?: { workspaceId?: string; read?: Read },
) {
  const inline = new Map<string, string>();
  const parts: UIMessage["parts"] = [];
  let fileCount = 0;

  for (const part of message.parts) {
    if (part.type !== "file") {
      parts.push(part);
      continue;
    }

    if (message.role !== "user") continue;

    fileCount += 1;
    if (fileCount > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new Error(`حداکثر ${MAX_ATTACHMENTS_PER_MESSAGE} پیوست در هر پیام مجاز است.`);
    }

    const mediaType = typeof part.mediaType === "string" ? part.mediaType.toLowerCase() : "";
    if (!isAcceptedAttachmentType(mediaType)) {
      throw new Error("فقط تصویر (png، jpg، webp، avif)، فایل PDF و اکسل (xlsx) پذیرفته می‌شود.");
    }

    const filename = normalizeAttachmentFilename(part.filename, mediaType);

    if (typeof part.url === "string" && part.url.startsWith("data:")) {
      const body = decodeDataUrl(part.url);
      if (!body || body.byteLength === 0 || body.byteLength > MAX_ATTACHMENT_BYTES) {
        throw new Error("پیوست خوانده نشد یا بزرگ‌تر از ۱۰ مگابایت است.");
      }
      const stored = await put({ fileName: filename, contentType: mediaType, body });
      const url = `${FILE_ROUTE}${stored.key}`;
      if (isInlineModelType(mediaType)) inline.set(url, part.url);
      parts.push({ type: "file", mediaType, filename, url });
      continue;
    }

    const key = typeof part.url === "string" ? safeFileKeyFromUrl(part.url, options?.workspaceId) : null;
    if (!key) {
      throw new Error("نشانی فایل پیوست معتبر نیست.");
    }

    const canonicalUrl = `${FILE_ROUTE}${key}`;
    if (isInlineModelType(mediaType) && options?.read) {
      const bytes = await options.read(key);
      inline.set(canonicalUrl, `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`);
    }
    parts.push({ type: "file", mediaType, filename, url: canonicalUrl });
  }

  return { message: { ...message, parts }, inline };
}

/** The storage key behind a stored file link, if it is one. */
export function fileKeyOf(part: FilePart) {
  return safeFileKeyFromUrl(part.url);
}

/**
 * What the model sees: every file becomes a note with its storage key (so tools can use it),
 * and this turn's images and PDFs are passed directly as file parts.
 */
export function forModel(messages: UIMessage[], inline: Map<string, string>): UIMessage[] {
  return messages.map((message) => {
    const notes: UIMessage["parts"] = [];
    const parts: UIMessage["parts"] = [];
    for (const part of message.parts) {
      if (part.type !== "file") {
        parts.push(part);
        continue;
      }
      const key = fileKeyOf(part);
      notes.push({ type: "text", text: `[پیوست: ${part.filename ?? "file"} — fileKey: ${key ?? "?"}]` });
      const data = inline.get(part.url);
      if (data && isInlineModelType(part.mediaType)) {
        parts.push({ type: "file", mediaType: part.mediaType, filename: part.filename, url: data });
      }
    }
    return { ...message, parts: [...parts, ...notes] };
  });
}
