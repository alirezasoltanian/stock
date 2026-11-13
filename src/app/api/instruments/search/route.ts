import { NextResponse } from "next/server";

import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { liveSources } from "@/lib/market/sources";

export async function GET(request: Request) {
  await workspaceCtx();
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (query.length < 2) return NextResponse.json({ results: [] });
  try {
    const results = await liveSources.tsetmc.search(query);
    return NextResponse.json({ results: results.slice(0, 15) });
  } catch {
    return NextResponse.json({ results: [], error: "TSETMC در دسترس نیست." }, { status: 502 });
  }
}
