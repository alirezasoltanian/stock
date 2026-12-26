import { NextResponse } from "next/server";

import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { liveSources } from "@/lib/market/sources";

export async function GET(request: Request) {
  await workspaceCtx();
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (query.length < 2) return NextResponse.json({ results: [] });

  const isLatinQuery = /^[A-Za-z0-9_\-\s]+$/.test(query);
  const [tseRes, cryptoRes] = await Promise.allSettled([
    liveSources.tsetmc.search(query),
    liveSources.nobitex.search ? liveSources.nobitex.search(query) : Promise.resolve([]),
  ]);

  const tse = tseRes.status === "fulfilled" ? tseRes.value : [];
  const crypto = cryptoRes.status === "fulfilled" ? cryptoRes.value : [];

  if (tseRes.status === "rejected" && cryptoRes.status === "rejected") {
    return NextResponse.json({ results: [], error: "منابع جستجوی نماد در دسترس نیستند." }, { status: 502 });
  }

  // Put crypto matches first when user types an English/crypto query (e.g. BTC, ETH) or when TSETMC has no matches.
  const combined = isLatinQuery ? [...crypto, ...tse] : [...tse.slice(0, 12), ...crypto.slice(0, 8)];
  return NextResponse.json({ results: combined.slice(0, 18) });
}
