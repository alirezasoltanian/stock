import { NextResponse } from "next/server";

import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import {
  FILE_ROUTE,
  isAcceptedAttachmentType,
  MAX_ATTACHMENT_BYTES,
  normalizeAttachmentFilename,
} from "@/lib/chat/attachments";
import { fileStorage } from "@/lib/storage";

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 30;
const uploadBuckets = new Map<string, number[]>();

function allowUpload(key: string, now = Date.now()): boolean {
  const recent = (uploadBuckets.get(key) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    uploadBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  uploadBuckets.set(key, recent);
  return true;
}

export async function POST(request: Request) {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  if (!allowUpload(`${ctx.organizationId}:${user.id}`)) {
    return NextResponse.json({ error: "تعداد آپلودها در این دقیقه بیش از حد مجاز است. کمی بعد دوباره امتحان کنید." }, { status: 429 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "درخواست آپلود نامعتبر است." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "فایلی ارسال نشده است." }, { status: 400 });
  }

  const mediaType = file.type.toLowerCase();
  if (!isAcceptedAttachmentType(mediaType)) {
    return NextResponse.json({ error: "فقط تصویر (png، jpg، webp، avif)، فایل PDF و اکسل (xlsx) پذیرفته می‌شود." }, { status: 400 });
  }

  if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json({ error: "حجم فایل باید کمتر از ۱۰ مگابایت باشد." }, { status: 400 });
  }

  const filename = normalizeAttachmentFilename(file.name, mediaType);
  const body = new Uint8Array(await file.arrayBuffer());
  const stored = await fileStorage().put({
    workspaceId: ctx.organizationId,
    fileName: filename,
    contentType: mediaType,
    body,
  });

  return NextResponse.json({
    id: crypto.randomUUID(),
    url: `${FILE_ROUTE}${stored.key}`,
    filename,
    mediaType,
  });
}
