import { NextResponse } from "next/server";

import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { fileStorage } from "@/lib/storage";

function contentTypeForKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".ogg") || lower.endsWith(".oga") || lower.endsWith(".opus")) return "audio/ogg";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return "application/octet-stream";
}

/** Opens an uploaded file through a link that expires in five minutes, only for its own workspace. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const { ctx } = await workspaceCtx({ portfolio: ["read"] });
  const rawSegments = (await params).key;
  if (rawSegments.some((segment) => /%2e/i.test(segment) || segment === "..")) {
    return NextResponse.json({ error: "پیدا نشد." }, { status: 404 });
  }
  const key = rawSegments.map(decodeURIComponent).join("/");
  if (!key.startsWith(`${ctx.organizationId}/`) || key.includes("..") || key.includes("\\")) {
    return NextResponse.json({ error: "پیدا نشد." }, { status: 404 });
  }

  const download = new URL(request.url).searchParams.get("download") === "1";
  if (download) {
    const bytes = await fileStorage().read(key);
    const baseName = (key.split("/").pop() ?? "file").replace(/[^a-zA-Z0-9._-]/g, "_");
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": contentTypeForKey(key),
        "Content-Disposition": `attachment; filename="${baseName}"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  return NextResponse.redirect(await fileStorage().signedUrl(key, 300));
}
