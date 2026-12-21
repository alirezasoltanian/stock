import { generateText, type UIMessage } from "ai";

import { modelFor } from "@/lib/ai/models";

const MAX_TITLE_CHARS = 60;

function extractPromptSnippet(message: UIMessage): string {
  const texts: string[] = [];
  let hasImage = false;
  let hasFile = false;
  for (const part of message.parts) {
    if (part.type === "text" && part.text.trim()) {
      texts.push(part.text.trim());
    } else if (part.type === "file") {
      if (part.mediaType.startsWith("image/")) hasImage = true;
      else hasFile = true;
    }
  }
  const combined = texts.join(" ").replace(/\s+/g, " ").trim();
  if (combined) return combined.slice(0, 400);
  if (hasImage) return "بررسی تصویر پیوست‌شده";
  if (hasFile) return "بررسی فایل پیوست‌شده";
  return "";
}

/** Generates a short Persian title in the background using the fast light model. Never throws. */
export async function generateConversationTitle(message: UIMessage): Promise<string | null> {
  const snippet = extractPromptSnippet(message);
  if (!snippet) return null;
  try {
    const result = await generateText({
      model: modelFor("light"),
      abortSignal: AbortSignal.timeout(10_000),
      system:
        "یک عنوان بسیار کوتاه (۳ تا ۶ کلمه، فارسی و بدون گیومه یا نقطه یا ایموجی) برای این گفتگو در دستیار بورس بنویس. فقط خود عنوان را برگردان.",
      prompt: snippet,
    });
    const cleaned = result.text
      .replace(/[\r\n]+/g, " ")
      .replace(/^["'«»*#\-:\s]+|["'«»*#\-:.\s]+$/g, "")
      .trim();
    if (!cleaned) return null;
    return cleaned.length > MAX_TITLE_CHARS ? `${cleaned.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : cleaned;
  } catch {
    return null;
  }
}
