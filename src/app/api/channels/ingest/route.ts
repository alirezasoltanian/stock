import { timingSafeEqual } from "node:crypto";

import { asc, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/db";
import { member, organization } from "@/db/schema";
import { createBaleClient } from "@/lib/bale/client";
import { notifyChannelSignalOnBale } from "@/lib/channels/alerts";
import { extractForwardSource } from "@/lib/channels/engine";
import { appendAudioTranscript, extractChannelSignal } from "@/lib/channels/extract";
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
  const pinnedOrgId = process.env.CHANNEL_INGEST_ORG_ID?.trim() || undefined;
  if (pinnedOrgId && requestedOrgId && requestedOrgId !== pinnedOrgId) {
    return null;
  }
  let targetOrgId = pinnedOrgId ?? requestedOrgId;
  if (!targetOrgId) {
    const orgs = await db.select({ id: organization.id }).from(organization).limit(2);
    if (orgs.length !== 1) return null;
    targetOrgId = orgs[0].id;
  }
  const [owner] = await db
    .select({ userId: member.userId })
    .from(member)
    .where(eq(member.organizationId, targetOrgId))
    .orderBy(sql`case when ${member.role} = 'owner' then 0 else 1 end`, asc(member.createdAt))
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

  let media: { bytes: Uint8Array; mediaType: string; fileName?: string } | undefined;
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
      media = { bytes, mediaType, fileName: attachment.fileName };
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
    picks: extracted.picks,
    summary: extracted.summary,
    rawText: appendAudioTranscript(rawText, extracted.transcript),
    uploadMedia,
    mediaType,
    entryPriceRial: extracted.entryPriceRial ? BigInt(Math.round(extracted.entryPriceRial)) : null,
    targetPriceRial: extracted.targetPriceRial ? BigInt(Math.round(extracted.targetPriceRial)) : null,
    stopLossRial: extracted.stopLossRial ? BigInt(Math.round(extracted.stopLossRial)) : null,
    publishedAt: new Date(),
  });

  // Notify linked Bale chats if this is a fresh signal or overlaps with portfolio holdings
  const baleToken = process.env.BALE_BOT_TOKEN?.trim();
  if (baleToken) {
    await notifyChannelSignalOnBale({
      db,
      bale: createBaleClient(baleToken),
      organizationId: ctx.organizationId,
      itemId: ingested.item.id,
      kind: extracted.kind,
      primarySymbol: ingested.item.primarySymbol,
      summary: extracted.summary,
      sourceName: ingested.sourceName,
      overlappingHoldings: ingested.overlappingHoldings,
      pickCount: ingested.pickCount,
      duplicate: ingested.duplicate,
      appBaseUrl: process.env.BETTER_AUTH_URL,
      postUrl: ingested.item.postUrl,
    });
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
