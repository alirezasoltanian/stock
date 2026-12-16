import { generateText } from "ai";

import { modelFor } from "@/lib/ai/models";

const AUDIO_INSTRUCTIONS = `تو پیام صوتی فارسی یک سرمایه‌گذار بورس ایران را مستقیم می‌شنوی.
دقیق و امانت‌دار، متن و منظور پیام را به فارسی روشن بنویس:
- نام نمادهای بورس ایران (مثل فولاد، فملی، شبندر، شپنا، خودرو، خساپا، تاصیکو، عیار، اهرم، کدال) را درست بنویس.
- اعداد، قیمت‌ها (ریال/تومان)، حجم، حد ضرر، هدف و نام کارگزاری (مفید، آگاه و...) را دقیق حفظ کن.
- هیچ تحلیلی اضافه نکن؛ فقط خواسته و گفتهٔ خود کاربر را بازگو کن.`;

/** Sends voice/audio bytes directly to the native multimodal model without a separate STT pipeline. */
export async function understandBaleAudio(bytes: Uint8Array, mediaType: string, caption?: string) {
  const { text } = await generateText({
    model: modelFor("vision"),
    system: AUDIO_INSTRUCTIONS,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: caption ? `کپشن کاربر: ${caption}\nپیام صوتی را بشنو و دقیق بنویس.` : "پیام صوتی کاربر را بشنو و دقیق بنویس." },
          { type: "file", data: bytes, mediaType },
        ],
      },
    ],
  });
  return text.trim();
}
