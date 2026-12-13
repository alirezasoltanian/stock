import type { UIMessage } from "ai";

import type { FileStorage } from "@/lib/storage";

const ACCEPTED = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
const MAX_BYTES = 10 * 1024 * 1024;
const FILE_ROUTE = "/api/files/";

type FilePart = Extract<UIMessage["parts"][number], { type: "file" }>;
type Put = (input: { fileName: string; contentType: string; body: Uint8Array }) => ReturnType<FileStorage["put"]>;

function decodeDataUrl(url: string) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!match) return null;
  return match[2] ? new Uint8Array(Buffer.from(match[3], "base64")) : new TextEncoder().encode(decodeURIComponent(match[3]));
}

/**
 * Moves the files of an incoming message into private storage. The stored message keeps a link;
 * `inline` keeps this turn's original data URLs so the model can see images once.
 */
export async function storeAttachments(message: UIMessage, put: Put) {
  const inline = new Map<string, string>();
  const parts: UIMessage["parts"] = [];
  for (const part of message.parts) {
    if (part.type !== "file" || !part.url.startsWith("data:")) {
      parts.push(part);
      continue;
    }
    if (!ACCEPTED.has(part.mediaType)) throw new Error("فقط تصویر (png، jpg، webp) و اکسل (xlsx) پذیرفته می‌شود.");
    const body = decodeDataUrl(part.url);
    if (!body || body.byteLength > MAX_BYTES) throw new Error("پیوست خوانده نشد یا بزرگ‌تر از ۱۰ مگابایت است.");
    const stored = await put({ fileName: part.filename ?? "attachment", contentType: part.mediaType, body });
    const url = `${FILE_ROUTE}${stored.key}`;
    inline.set(url, part.url);
    parts.push({ type: "file", mediaType: part.mediaType, filename: part.filename, url });
  }
  return { message: { ...message, parts }, inline };
}

/** The storage key behind a stored file link, if it is one. */
export function fileKeyOf(part: FilePart) {
  return part.url.startsWith(FILE_ROUTE) ? part.url.slice(FILE_ROUTE.length) : null;
}

/**
 * What the model sees: every file becomes a note with its storage key (so tools can use it),
 * and only this turn's images are sent as images.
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
      if (data && part.mediaType.startsWith("image/")) parts.push({ ...part, url: data });
    }
    return { ...message, parts: [...parts, ...notes] };
  });
}
