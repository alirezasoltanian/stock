import { z } from "zod";
import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import { readAiEnv } from "@/lib/env";

const maxBytes = 8 * 1024 * 1024;
const formats: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a" };
const transcript = z.object({ text: z.string().trim().min(1) });

export async function POST(request: Request) {
  try {
    await workspaceCtx({ portfolio: ["read"] });
  } catch (error) {
    if (error instanceof ForbiddenError) return Response.json({ error: "دسترسی ندارید." }, { status: 403 });
    throw error;
  }
  const model = process.env.MODEL_TRANSCRIPTION?.trim();
  if (!model || !process.env.LLM_GATEWAY_API_KEY) {
    return Response.json({ error: "مدل تبدیل صدا یا کلید گیت‌وی تنظیم نشده است." }, { status: 503 });
  }
  if (Number(request.headers.get("content-length")) > maxBytes + 4096) {
    return Response.json({ error: "حجم ضبط بیش از حد مجاز است." }, { status: 413 });
  }
  const input = await request.formData().catch(() => null);
  const audio = input?.get("file");
  if (!(audio instanceof File) || !audio.size) {
    return Response.json({ error: "فایل صوتی دریافت نشد." }, { status: 400 });
  }
  if (audio.size > maxBytes) {
    return Response.json({ error: "حجم ضبط بیش از حد مجاز است." }, { status: 413 });
  }
  const extension = formats[audio.type.split(";")[0]];
  if (!extension) return Response.json({ error: "قالب صوتی پشتیبانی نمی‌شود." }, { status: 415 });

  const form = new FormData();
  form.set("file", audio, `recording.${extension}`);
  form.set("model", model);
  form.set("language", "fa");
  const { baseURL, apiKey } = readAiEnv();
  let response: Response;
  try {
    response = await fetch(`${baseURL.replace(/\/+$/, "")}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]),
    });
  } catch {
    return Response.json({ error: "ارتباط با گیت‌وی برای تبدیل صدا برقرار نشد." }, { status: 502 });
  }
  if (!response.ok) {
    return Response.json({ error: `گیت‌وی فایل صوتی را نپذیرفت (خطای ${response.status}).` }, { status: 502 });
  }
  const parsed = transcript.safeParse(await response.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "متنی از صدا دریافت نشد." }, { status: 422 });
  return Response.json(parsed.data);
}
