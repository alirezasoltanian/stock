import { NextResponse } from "next/server";

import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { fileStorage } from "@/lib/storage";

/** Opens an uploaded file through a link that expires in five minutes, only for its own workspace. */
export async function GET(_request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const { ctx } = await workspaceCtx({ portfolio: ["read"] });
  const key = (await params).key.map(decodeURIComponent).join("/");
  if (!key.startsWith(`${ctx.organizationId}/`) || key.includes("..")) {
    return NextResponse.json({ error: "پیدا نشد." }, { status: 404 });
  }
  return NextResponse.redirect(await fileStorage().signedUrl(key, 300));
}
