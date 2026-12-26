import { eq } from "drizzle-orm";

import { portfolioBranch } from "@/db/schema";
import type { Db } from "@/db/types";
import type { BaleClient, BaleInlineKeyboard } from "@/lib/bale/client";
import { listWorkspaceBaleLinks } from "@/lib/bale/link";

import { ITEM_KIND_LABELS } from "./engine";

export type ChannelSignalAlertInput = {
  db: Db;
  bale: BaleClient;
  organizationId: string;
  itemId: string;
  kind: "signal_buy" | "signal_sell" | "analysis" | "news" | "noise";
  primarySymbol: string | null;
  summary: string;
  sourceName: string;
  overlappingHoldings: string[];
  pickCount?: number;
  duplicate: boolean;
  appBaseUrl?: string;
  postUrl?: string | null;
};

/** Sends an instant Bale PV alert when an ingested channel item is a buy/sell signal or overlaps current holdings. */
export async function notifyChannelSignalOnBale(input: ChannelSignalAlertInput): Promise<number> {
  if (input.duplicate || input.kind === "noise") return 0;

  const isSignal = input.kind === "signal_buy" || input.kind === "signal_sell";
  const hasOverlap = input.overlappingHoldings.length > 0;
  if (!isSignal && !hasOverlap) return 0;

  const links = await listWorkspaceBaleLinks(input.db, input.organizationId);
  if (links.length === 0) return 0;

  const branches = isSignal
    ? await input.db
        .select()
        .from(portfolioBranch)
        .where(eq(portfolioBranch.organizationId, input.organizationId))
        .limit(4)
    : [];

  const keyboard: BaleInlineKeyboard | undefined =
    branches.length > 0 && input.primarySymbol
      ? {
          inline_keyboard: branches.map((branch) => [
            { text: `🌿 افزودن به شاخه «${branch.name}»`, callback_data: `bradd:${branch.id}:${input.itemId}` },
          ]),
        }
      : undefined;

  const base = input.appBaseUrl?.replace(/\/+$/, "");
  const linkLine = base
    ? `🔗 ${base}/channels/posts/${input.itemId}`
    : input.postUrl
      ? `🔗 ${input.postUrl}`
      : "";
  const kindLabel =
    input.kind === "analysis" && (input.pickCount ?? 0) > 0
      ? `${ITEM_KIND_LABELS[input.kind]} (واچ‌لیست ${(input.pickCount ?? 0).toLocaleString("fa-IR")} نماد)`
      : ITEM_KIND_LABELS[input.kind];
  const header = hasOverlap
    ? `🔔 تلاقی با سبد شما (${input.overlappingHoldings.join("، ")}) — ${kindLabel}`
    : `📡 ${kindLabel} جدید — ${input.primarySymbol ?? ""}`;
  const text = [header, `منبع: ${input.sourceName}`, input.summary, linkLine].filter(Boolean).join("\n");

  let sent = 0;
  for (const link of links) {
    try {
      await input.bale.sendMessage({ chatId: link.baleChatId, text, replyMarkup: keyboard });
      sent++;
    } catch (error) {
      console.warn(`[channels] bale alert failed for chat ${link.baleChatId}:`, (error as Error).message);
    }
  }
  return sent;
}
