import { timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/db";
import { member, organization, portfolioBranch } from "@/db/schema";
import { createBaleClient, type BaleInlineKeyboard } from "@/lib/bale/client";
import { listWorkspaceBaleLinks } from "@/lib/bale/link";
import { extractForwardSource, ITEM_KIND_LABELS } from "@/lib/channels/engine";
import { extractChannelSignal } from "@/lib/channels/extract";
import { ingestChannelItem, makeDedupeKey } from "@/lib/channels/service";
import { liveSources } from "@/lib/market/sources";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { fileStorage } from "@/lib/storage";

export const maxDuration = 120;

const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

const ingestSchema = z.object({
  organizationId: z.string().min(1).optional(),
  dedupeKey: z.string().min(3).max(200).optional(),
  text: z.string().max(20_000).optional(),
  source: z
    .object({
      externalKey: z.string().min(1).max(160),
      name: z.string().min(1).max(160),
      username: z.string().max(64).nullable().optional(),
      origin: z.enum(["bale_channel", "bale_user", "telegram_copy", "manual"]).default("telegram_copy"),
    })
    .optional(),
  media: z
    .object({
      base64: z.string().min(1),
      mediaType: z.string().min(3).max(120),
      fileName: z.string().min(1).max(180).optional(),
    })
    .optional(),
});

function verifyBearer(header: string | null, expected: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const provided = header.slice(7).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function resolveTargetWorkspace(requestedOrgId?: string): Promise<WorkspaceCtx | null> {
  const orgId = requestedOrgId ?? process.env.CHANNEL_INGEST_ORG_ID?.trim();
  let targetOrgId = orgId;
  if (!targetOrgId) {
    const orgs = await db.select({ id: organization.id }).from(organization).limit(2);
    if (orgs.length !== 1) return null;
    targetOrgId = orgs[0].id;
  }
  const [owner] = await db
    .select({ userId: member.userId })
    .from(member)
    .where(eq(member.organizationId, targetOrgId))
    .limit(1);
  if (!owner) return null;
  return { db, organizationId: targetOrgId, userId: owner.userId };
}

export async function POST(request: Request) {
  const secret = process.env.CHANNEL_INGEST_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "CHANNEL_INGEST_SECRET is not configured." }, { status: 503 });
  }
  if (!verifyBearer(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = ingestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const rawText = (parsed.data.text ?? "").trim();
  if (!rawText && !parsed.data.media) {
    return NextResponse.json({ error: "Either text or media is required." }, { status: 400 });
  }

  const ctx = await resolveTargetWorkspace(parsed.data.organizationId);
  if (!ctx) {
    return NextResponse.json({ error: "Target workspace could not be resolved. Set CHANNEL_INGEST_ORG_ID." }, { status: 400 });
  }

  let media: { bytes: Uint8Array; mediaType: string } | undefined;
  let uploadMedia: (() => Promise<{ key: string }>) | undefined;
  let mediaType: string | null = null;

  if (parsed.data.media) {
    const bytes = Uint8Array.from(Buffer.from(parsed.data.media.base64, "base64"));
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_MEDIA_BYTES) {
      return NextResponse.json({ error: "Media file size out of bounds." }, { status: 413 });
    }
    const attachment = parsed.data.media;
    uploadMedia = () => fileStorage().put({
      workspaceId: ctx.organizationId,
      fileName: attachment.fileName ?? "telegram-attachment",
      contentType: attachment.mediaType,
      body: bytes,
    });
    mediaType = parsed.data.media.mediaType;
    if (mediaType.startsWith("image/") || mediaType === "application/pdf" || mediaType.startsWith("audio/")) {
      media = { bytes, mediaType };
    }
  }

  const source = parsed.data.source
    ? {
        externalKey: parsed.data.source.externalKey,
        name: parsed.data.source.name,
        username: parsed.data.source.username ?? null,
        origin: parsed.data.source.origin,
      }
    : extractForwardSource({ text: rawText });

  const dedupeKey =
    parsed.data.dedupeKey ??
    makeDedupeKey({
      text: `${source.externalKey}:${rawText}`,
      mediaBytes: media?.bytes,
    });

  const extracted = await extractChannelSignal({ text: rawText || undefined, media });
  const ingested = await ingestChannelItem(ctx, liveSources, {
    dedupeKey,
    source,
    kind: extracted.kind,
    symbols: extracted.symbols,
    primarySymbol: extracted.primarySymbol,
    summary: extracted.summary,
    rawText,
    uploadMedia,
    mediaType,
    entryPriceRial: extracted.entryPriceRial ? BigInt(Math.round(extracted.entryPriceRial)) : null,
    targetPriceRial: extracted.targetPriceRial ? BigInt(Math.round(extracted.targetPriceRial)) : null,
    stopLossRial: extracted.stopLossRial ? BigInt(Math.round(extracted.stopLossRial)) : null,
    publishedAt: new Date(),
  });

  // Notify linked Bale chats if this is a fresh signal or overlaps with portfolio holdings
  const baleToken = process.env.BALE_BOT_TOKEN?.trim();
  const isSignal = extracted.kind === "signal_buy" || extracted.kind === "signal_sell";
  const hasOverlap = ingested.overlappingHoldings.length > 0;
  if (baleToken && !ingested.duplicate && extracted.kind !== "noise" && (isSignal || hasOverlap)) {
    const links = await listWorkspaceBaleLinks(db, ctx.organizationId);
    if (links.length > 0) {
      const bale = createBaleClient(baleToken);
      const branches = isSignal
        ? await db.select().from(portfolioBranch).where(eq(portfolioBranch.organizationId, ctx.organizationId)).limit(4)
        : [];
      const keyboard: BaleInlineKeyboard | undefined =
        branches.length > 0 && ingested.item.primarySymbol
          ? {
              inline_keyboard: branches.map((b) => [
                { text: `🌿 افزودن به شاخه «${b.name}»`, callback_data: `bradd:${b.id}:${ingested.item.id}` },
              ]),
            }
          : undefined;
      const header = hasOverlap
        ? `🔔 تلاقی با سبد شما (${ingested.overlappingHoldings.join("، ")}) — ${ITEM_KIND_LABELS[extracted.kind]}`
        : `📡 ${ITEM_KIND_LABELS[extracted.kind]} جدید — ${ingested.item.primarySymbol ?? ""}`;
      const alertText = `${header}\nمنبع: ${ingested.sourceName}\n${extracted.summary}`;
      for (const link of links) {
        await bale.sendMessage({ chatId: link.baleChatId, text: alertText, replyMarkup: keyboard }).catch(() => {});
      }
    }
  }

  return NextResponse.json({
    ok: true,
    duplicate: ingested.duplicate,
    itemId: ingested.item.id,
    sourceName: ingested.sourceName,
    kind: extracted.kind,
    primarySymbol: extracted.primarySymbol,
    overlappingHoldings: ingested.overlappingHoldings,
  });
}
