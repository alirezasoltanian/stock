import { generateText } from "ai";

import { modelFromConfig, type AiProviderRuntimeConfig } from "@/lib/ai/models";
import { readAiEnv } from "@/lib/env";

const AUDIO_INSTRUCTIONS = `تو پیام صوتی فارسی یک سرمایه‌گذار بورس ایران را مستقیم می‌شنوی.
دقیق و امانت‌دار، متن و منظور پیام را به فارسی روشن بنویس:
- نام نمادهای بورس ایران (مثل فولاد، فملی، شبندر، شپنا، خودرو، خساپا، تاصیکو، عیار، اهرم، کدال) را درست بنویس.
- اعداد، قیمت‌ها (ریال/تومان)، حجم، حد ضرر، هدف و نام کارگزاری (مفید، آگاه و...) را دقیق حفظ کن.
- هیچ تحلیلی اضافه نکن؛ فقط خواسته و گفتهٔ خود کاربر را بازگو کن.`;

const EXTENSION_BY_MIME: Record<string, string> = {
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

const OPENAI_COMPAT_NATIVE_AUDIO = new Set(["audio/wav", "audio/mp3", "audio/mpeg"]);

function baseMime(mediaType: string): string {
  return mediaType.split(";")[0]?.trim().toLowerCase() || "audio/ogg";
}

function resolveGateway(aiConfig?: AiProviderRuntimeConfig | null) {
  if (aiConfig) {
    return { baseURL: aiConfig.baseURL, apiKey: aiConfig.apiKey, visionModel: aiConfig.models.vision };
  }
  const env = readAiEnv();
  return { baseURL: env.baseURL, apiKey: env.apiKey, visionModel: env.models.vision };
}

/** Transcribes audio via OpenAI-compatible `/audio/transcriptions` when `MODEL_TRANSCRIPTION` is configured. */
async function tryGatewayTranscription(
  bytes: Uint8Array,
  mediaType: string,
  options?: { aiConfig?: AiProviderRuntimeConfig | null; fetchFn?: typeof fetch; transcriptionModel?: string },
): Promise<string | null> {
  const model = (options?.transcriptionModel ?? process.env.MODEL_TRANSCRIPTION)?.trim();
  if (!model) return null;

  const mime = baseMime(mediaType);
  const ext = EXTENSION_BY_MIME[mime] ?? "ogg";
  const { baseURL, apiKey } = resolveGateway(options?.aiConfig);
  const fetchImpl = options?.fetchFn ?? fetch;

  const form = new FormData();
  form.set("file", new Blob([Buffer.from(bytes)], { type: mime }), `voice.${ext}`);
  form.set("model", model);
  form.set("language", "fa");

  const timeoutMs = bytes.byteLength >= 3 * 1024 * 1024 ? 90_000 : 60_000;
  const response = await fetchImpl(`${baseURL.replace(/\/+$/, "")}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Transcription endpoint failed (${response.status})`);
  }
  const json = (await response.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof json?.text === "string" ? json.text.trim() : "";
  return text || null;
}

/**
 * Calls `/chat/completions` directly with `input_audio` for formats (such as `audio/ogg` from Bale/Telegram)
 * that `@ai-sdk/openai-compatible` rejects client-side before reaching the multimodal gateway.
 */
async function understandAudioViaChatCompletions(
  bytes: Uint8Array,
  mediaType: string,
  caption?: string,
  options?: { aiConfig?: AiProviderRuntimeConfig | null; fetchFn?: typeof fetch },
): Promise<string> {
  const mime = baseMime(mediaType);
  const format = EXTENSION_BY_MIME[mime] ?? "ogg";
  const { baseURL, apiKey, visionModel } = resolveGateway(options?.aiConfig);
  const fetchImpl = options?.fetchFn ?? fetch;

  const prompt = caption
    ? `کپشن کاربر: ${caption}\nپیام صوتی را بشنو و دقیق بنویس.`
    : "پیام صوتی کاربر را بشنو و دقیق بنویس.";

  const timeoutMs = bytes.byteLength >= 3 * 1024 * 1024 ? 120_000 : 60_000;
  const response = await fetchImpl(`${baseURL.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: visionModel,
      messages: [
        { role: "system", content: AUDIO_INSTRUCTIONS },
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "input_audio",
              input_audio: {
                data: Buffer.from(bytes).toString("base64"),
                format,
              },
            },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Audio chat completion failed (${response.status}): ${detail.slice(0, 200)}`);
  }
  const json = (await response.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  } | null;
  const raw = json?.choices?.[0]?.message?.content;
  const text =
    typeof raw === "string"
      ? raw.trim()
      : Array.isArray(raw)
        ? raw
            .map((part) => (part?.type === "text" && typeof part.text === "string" ? part.text : ""))
            .join("")
            .trim()
        : "";
  if (!text) throw new Error("Empty audio understanding response");
  return text;
}

/**
 * Understands voice/audio bytes reliably across all Bale/Telegram formats (including `audio/ogg`):
 * prefers `/audio/transcriptions` when `MODEL_TRANSCRIPTION` is configured, and falls back to
 * multimodal chat completions without hitting `@ai-sdk/openai-compatible`'s wav/mp3-only restriction.
 */
export async function understandBaleAudio(
  bytes: Uint8Array,
  mediaType: string,
  caption?: string,
  options?: { aiConfig?: AiProviderRuntimeConfig | null; fetchFn?: typeof fetch; transcriptionModel?: string },
): Promise<string> {
  const mime = baseMime(mediaType);

  try {
    const transcribed = await tryGatewayTranscription(bytes, mime, options);
    if (transcribed) return transcribed;
  } catch (err) {
    console.warn("[bale] audio transcription endpoint failed, falling back to multimodal chat:", (err as Error).message);
  }

  if (OPENAI_COMPAT_NATIVE_AUDIO.has(mime) && !options?.fetchFn) {
    const { text } = await generateText({
      model: modelFromConfig("vision", options?.aiConfig),
      system: AUDIO_INSTRUCTIONS,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: caption ? `کپشن کاربر: ${caption}\nپیام صوتی را بشنو و دقیق بنویس.` : "پیام صوتی کاربر را بشنو و دقیق بنویس.",
            },
            { type: "file", data: bytes, mediaType: mime },
          ],
        },
      ],
    });
    return text.trim();
  }

  return understandAudioViaChatCompletions(bytes, mime, caption, options);
}
