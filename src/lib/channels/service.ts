import { appendAudioTranscript } from "./extract";
import { telegramPostLink } from "./post-links";
import { createHash } from "node:crypto";

import { and, asc, desc, eq, gt, gte, inArray, isNull, ne, sql } from "drizzle-orm";

import {
  baleInboxChannel,
  baleLinkCode,
  branchAction,
  channelContextCursor,
  channelItem,
  instrument,
  portfolioBranch,
  signalSource,
} from "@/db/schema";
import type { Db } from "@/db/types";
import { tehranDate } from "@/lib/dates";
import { resolveSymbol } from "@/lib/import/resolve";
import { replay } from "@/lib/ledger/engine";
import { refreshQuotes, storedHistory } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { portfolioOverview } from "@/lib/portfolio/overview";
import { listAccounts, loadEvents, type WorkspaceCtx } from "@/lib/portfolio/service";
import { createTradeImportProposal } from "@/lib/proposals/service";

import {
  computeSourceScorecards,
  computeVirtualQuantity,
  detectConsensusAndConflicts,
  evaluateBranch,
  evaluateSignalLifecycle,
  type BaseBranchPosition,
  type BranchAllocationMode,
  type ExtractedForwardSource,
  type SignalDailyQuote,
  type SignalScoreItem,
} from "./engine";
import { shiftIsoDate, type SignalInstrumentMeta } from "./market-rules";

export type ContextMode = "today" | "since" | "window" | "all";
export type InboxPlatform = "bale" | "telegram";

/** Consumes a 10-minute one-time code to bind a private Bale or Telegram inbox channel/group/chat to a workspace. */
export async function bindInboxChannelByCode(
  db: Db,
  input: { code: string; baleChatId: string; title: string; username?: string | null; platform?: InboxPlatform },
  now = new Date(),
) {
  const normalized = input.code.trim().toUpperCase();
  const platform: InboxPlatform = input.platform ?? "bale";
  return db.transaction(async (tx) => {
    const [consumed] = await tx
      .update(baleLinkCode)
      .set({ usedAt: now })
      .where(and(eq(baleLinkCode.code, normalized), isNull(baleLinkCode.usedAt), gt(baleLinkCode.expiresAt, now)))
      .returning();
    if (!consumed) throw new Error("کد اتصال کانال نامعتبر یا منقضی شده است.");

    const [bound] = await tx
      .insert(baleInboxChannel)
      .values({
        organizationId: consumed.organizationId,
        platform,
        baleChatId: input.baleChatId,
        title: input.title.trim() || `کانال ${input.baleChatId}`,
        username: input.username ?? null,
        active: true,
        linkedBy: consumed.userId,
        linkedAt: now,
      })
      .onConflictDoUpdate({
        target: [baleInboxChannel.platform, baleInboxChannel.baleChatId],
        set: {
          organizationId: consumed.organizationId,
          title: input.title.trim() || `کانال ${input.baleChatId}`,
          username: input.username ?? null,
          active: true,
          linkedBy: consumed.userId,
          linkedAt: now,
        },
      })
      .returning();

    return bound;
  });
}

export async function getInboxChannelByChatId(db: Db, baleChatId: string, platform: InboxPlatform = "bale") {
  const [row] = await db
    .select()
    .from(baleInboxChannel)
    .where(
      and(
        eq(baleInboxChannel.platform, platform),
        eq(baleInboxChannel.baleChatId, baleChatId),
        eq(baleInboxChannel.active, true),
      ),
    );
  return row ?? null;
}

export async function listInboxChannels(ctx: WorkspaceCtx) {
  return ctx.db
    .select()
    .from(baleInboxChannel)
    .where(eq(baleInboxChannel.organizationId, ctx.organizationId))
    .orderBy(desc(baleInboxChannel.linkedAt));
}

export async function unlinkInboxChannel(ctx: WorkspaceCtx, id: string) {
  await ctx.db
    .delete(baleInboxChannel)
    .where(and(eq(baleInboxChannel.id, id), eq(baleInboxChannel.organizationId, ctx.organizationId)));
}

function normalizeHandle(username?: string | null): string | null {
  const clean = username?.trim().replace(/^@+/, "");
  return clean ? clean : null;
}

async function upsertSignalSource(ctx: WorkspaceCtx, source: ExtractedForwardSource) {
  const cleanUsername = normalizeHandle(source.username);

  const [existing] = await ctx.db
    .select()
    .from(signalSource)
    .where(and(eq(signalSource.organizationId, ctx.organizationId), eq(signalSource.externalKey, source.externalKey)));
  if (existing) {
    const patch: Partial<typeof signalSource.$inferInsert> = {};
    if (!existing.username && cleanUsername) patch.username = cleanUsername;
    if (existing.name.startsWith("@") && source.name && !source.name.startsWith("@")) patch.name = source.name;
    if (Object.keys(patch).length > 0) {
      const [updated] = await ctx.db
        .update(signalSource)
        .set(patch)
        .where(eq(signalSource.id, existing.id))
        .returning();
      return updated ?? existing;
    }
    return existing;
  }

  // Unify channels across Telegram direct & Bale fallback when they share the same @username
  if (cleanUsername) {
    const lowerUsername = cleanUsername.toLowerCase();
    const [byHandle] = await ctx.db
      .select()
      .from(signalSource)
      .where(
        and(
          eq(signalSource.organizationId, ctx.organizationId),
          sql`lower(ltrim(coalesce(${signalSource.username}, ''), '@')) = ${lowerUsername}`,
        ),
      )
      .limit(1);
    if (byHandle) {
      const patch: Partial<typeof signalSource.$inferInsert> = {};
      if (byHandle.externalKey.startsWith("handle:") && source.externalKey.startsWith("tg:")) {
        patch.externalKey = source.externalKey;
      }
      if (byHandle.name.startsWith("@") && source.name && !source.name.startsWith("@")) {
        patch.name = source.name;
      }
      if (Object.keys(patch).length > 0) {
        const [updated] = await ctx.db
          .update(signalSource)
          .set(patch)
          .where(eq(signalSource.id, byHandle.id))
          .returning();
        return updated ?? byHandle;
      }
      return byHandle;
    }
  }

  const [created] = await ctx.db
    .insert(signalSource)
    .values({
      organizationId: ctx.organizationId,
      externalKey: source.externalKey,
      name: source.name,
      origin: source.origin,
      username: cleanUsername,
    })
    .returning();
  return created;
}

async function heldSymbolSet(ctx: WorkspaceCtx): Promise<Set<string>> {
  const accounts = await listAccounts(ctx);
  if (accounts.length === 0) return new Set();
  const entries = await loadEvents(ctx, accounts.map((a) => a.id));
  const byAcc = new Map<string, typeof entries>();
  for (const e of entries) byAcc.set(e.accountId, [...(byAcc.get(e.accountId) ?? []), e]);
  const heldInsCodes = new Set<string>();
  for (const list of byAcc.values()) {
    const state = replay(list.map((e) => e.event));
    for (const [code, pos] of state.positions) {
      if (pos.quantity > 0n) heldInsCodes.add(code);
    }
  }
  if (heldInsCodes.size === 0) return new Set();
  const rows = await ctx.db
    .select({ symbol: instrument.symbol })
    .from(instrument)
    .where(inArray(instrument.insCode, [...heldInsCodes]));
  return new Set(rows.map((r) => normalizeFa(r.symbol)));
}

export function makeDedupeKey(parts: { forwardChatId?: string | number; forwardMessageId?: string | number; text?: string; mediaBytes?: Uint8Array }) {
  if (parts.forwardChatId !== undefined && parts.forwardMessageId !== undefined) {
    return `bale_fwd:${parts.forwardChatId}:${parts.forwardMessageId}`;
  }
  const hash = createHash("sha256");
  if (parts.text) hash.update(parts.text.trim());
  if (parts.mediaBytes) hash.update(parts.mediaBytes);
  return `hash:${hash.digest("hex").slice(0, 32)}`;
}

/** Stores a parsed channel message/signal with deduplication, symbol resolution, and portfolio overlap detection. */
export async function ingestChannelItem(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  input: {
    dedupeKey: string;
    source: ExtractedForwardSource;
    kind: "signal_buy" | "signal_sell" | "analysis" | "news" | "noise";
    symbols: string[];
    primarySymbol: string | null;
    summary: string;
    postUrl?: string | null;
    inboxUrl?: string | null;
    rawText: string;
    uploadMedia?: () => Promise<{ key: string }>;
    mediaFileKey?: string | null;
    mediaType?: string | null;
    entryPriceRial?: bigint | null;
    targetPriceRial?: bigint | null;
    stopLossRial?: bigint | null;
    publishedAt?: Date;
  },
) {
  const [dup] = await ctx.db
    .select()
    .from(channelItem)
    .where(and(eq(channelItem.organizationId, ctx.organizationId), eq(channelItem.dedupeKey, input.dedupeKey)));
  if (dup) return { item: dup, duplicate: true, overlappingHoldings: [] as string[], sourceName: input.source.name };

  const sourceRow = await upsertSignalSource(ctx, input.source);
  const symbols = [...new Set(input.symbols.map((s) => normalizeFa(s)).filter(Boolean))];
  const primarySymbol = input.primarySymbol ? normalizeFa(input.primarySymbol) : (symbols[0] ?? null);

  let primaryInsCode: string | null = null;
  let entryPriceRial = input.entryPriceRial ?? null;

  if (primarySymbol) {
    const match = await resolveSymbol(sources, primarySymbol).catch(() => ({ status: "unresolved" as const }));
    if (match.status !== "unresolved") {
      primaryInsCode = match.insCode;
      // Ensure instrument exists in local table before linking FK
      const [exists] = await ctx.db.select({ insCode: instrument.insCode }).from(instrument).where(eq(instrument.insCode, match.insCode));
      if (!exists) {
        const info = await sources.tsetmc.info(match.insCode).catch(() => null);
        if (info) {
          await ctx.db
            .insert(instrument)
            .values({
              insCode: info.insCode,
              symbol: info.symbol,
              name: info.name,
              isin: info.isin,
              market: info.market,
              kind: info.kind,
              boardCode: info.boardCode,
              sectorName: info.sectorName,
              strikeRial: info.strikeRial,
              expiresOn: info.expiresOn,
              contractSize: info.contractSize,
            })
            .onConflictDoNothing();
        } else {
          primaryInsCode = null;
        }
      }
      if (primaryInsCode && (input.kind === "signal_buy" || input.kind === "signal_sell")) {
        const [quote] = await refreshQuotes(ctx.db, sources, [primaryInsCode], input.publishedAt ?? new Date()).catch(() => []);
        if (!entryPriceRial && quote && quote.closeRial > 0n) entryPriceRial = quote.closeRial;
      }
    }
  }

  const [created] = await ctx.db
    .insert(channelItem)
    .values({
      organizationId: ctx.organizationId,
      sourceId: sourceRow.id,
      dedupeKey: input.dedupeKey,
      kind: input.kind,
      symbols,
      primarySymbol,
      primaryInsCode,
      summary: input.summary.trim(),
      rawText: input.rawText.trim(),
      postUrl: input.postUrl ?? telegramPostLink(input.dedupeKey, input.source),
      inboxUrl: input.inboxUrl,
      mediaFileKey: input.mediaFileKey ?? (await input.uploadMedia?.())?.key ?? null,
      mediaType: input.mediaType ?? null,
      entryPriceRial,
      targetPriceRial: input.targetPriceRial ?? null,
      stopLossRial: input.stopLossRial ?? null,
      publishedAt: input.publishedAt ?? new Date(),
    })
    .returning();

  const held = await heldSymbolSet(ctx);
  const overlappingHoldings = symbols.filter((s) => held.has(s));

  return { item: created, duplicate: false, overlappingHoldings, sourceName: sourceRow.name };
}

export async function getContextCursor(ctx: WorkspaceCtx) {
  const [row] = await ctx.db
    .select()
    .from(channelContextCursor)
    .where(eq(channelContextCursor.organizationId, ctx.organizationId));
  return row ?? { organizationId: ctx.organizationId, mode: "today" as ContextMode, cutAt: null, windowDays: 1, focusFilter: null, updatedAt: new Date() };
}

export async function updateContextCursor(
  ctx: WorkspaceCtx,
  patch: { mode?: ContextMode; cutAt?: Date | null; windowDays?: number; focusFilter?: string | null },
) {
  const current = await getContextCursor(ctx);
  const next = {
    organizationId: ctx.organizationId,
    mode: patch.mode ?? current.mode,
    cutAt: patch.cutAt !== undefined ? patch.cutAt : current.cutAt,
    windowDays: patch.windowDays ?? current.windowDays,
    focusFilter: patch.focusFilter !== undefined ? patch.focusFilter : current.focusFilter,
    updatedAt: new Date(),
  };
  await ctx.db
    .insert(channelContextCursor)
    .values(next)
    .onConflictDoUpdate({
      target: channelContextCursor.organizationId,
      set: {
        mode: next.mode,
        cutAt: next.cutAt,
        windowDays: next.windowDays,
        focusFilter: next.focusFilter,
        updatedAt: next.updatedAt,
      },
    });
  return next;
}

/** Returns non-noise channel items strictly inside the active context cursor (/today, /cut, /window, /focus). */
export async function listActiveChannelItems(ctx: WorkspaceCtx, now = new Date()) {
  const cursor = await getContextCursor(ctx);
  const conditions = [eq(channelItem.organizationId, ctx.organizationId), ne(channelItem.kind, "noise"), ne(channelItem.summary, "")];

  if (cursor.mode === "today") {
    const startOfTehranDay = new Date(`${tehranDate(now)}T00:00:00+03:30`);
    conditions.push(gte(channelItem.publishedAt, startOfTehranDay));
  } else if (cursor.mode === "since" && cursor.cutAt) {
    conditions.push(gte(channelItem.publishedAt, cursor.cutAt));
  } else if (cursor.mode === "window") {
    const from = new Date(now.getTime() - Math.max(1, cursor.windowDays) * 24 * 60 * 60 * 1000);
    conditions.push(gte(channelItem.publishedAt, from));
  }

  const rows = await ctx.db
    .select({
      item: channelItem,
      sourceName: signalSource.name,
    })
    .from(channelItem)
    .leftJoin(signalSource, eq(signalSource.id, channelItem.sourceId))
    .where(and(...conditions))
    .orderBy(desc(channelItem.publishedAt))
    .limit(80);

  const mapped = rows.map(({ item, sourceName }) => ({ ...item, sourceName: sourceName ?? "منبع نامشخص" }));
  if (!cursor.focusFilter?.trim()) return mapped;
  const q = normalizeFa(cursor.focusFilter);
  return mapped.filter(
    (row) =>
      row.symbols.some((s) => normalizeFa(s).includes(q)) ||
      (row.primarySymbol && normalizeFa(row.primarySymbol).includes(q)) ||
      normalizeFa(row.sourceName).includes(q),
  );
}

/** Loads one workspace-scoped channel item with its source name for detailed inspection (full text & attachment). */
export async function getChannelItemById(ctx: WorkspaceCtx, itemId: string) {
  const [row] = await ctx.db
    .select({
      item: channelItem,
      sourceName: signalSource.name,
    })
    .from(channelItem)
    .leftJoin(signalSource, and(eq(signalSource.id, channelItem.sourceId), eq(signalSource.organizationId, ctx.organizationId)))
    .where(and(eq(channelItem.id, itemId), eq(channelItem.organizationId, ctx.organizationId)))
    .limit(1);
  if (!row) return null;
  return { ...row.item, sourceName: row.sourceName ?? "منبع نامشخص" };
}

export type ChannelMediaKind = "audio" | "image" | "pdf";

export type ChannelItemSearchFilter = {
  symbol?: string;
  source?: string;
  query?: string;
  mediaKind?: ChannelMediaKind;
  limit?: number;
};

function normQuery(value: string | null | undefined): string {
  return normalizeFa(value ?? "").toLowerCase();
}

function matchesMediaKind(mediaType: string | null | undefined, mediaKind?: ChannelMediaKind): boolean {
  if (!mediaKind) return true;
  const lower = (mediaType ?? "").toLowerCase();
  if (mediaKind === "audio") return lower.startsWith("audio/");
  if (mediaKind === "image") return lower.startsWith("image/");
  if (mediaKind === "pdf") return lower === "application/pdf";
  return true;
}

type ChannelItemRowWithSource = typeof channelItem.$inferSelect & {
  sourceName: string;
  sourceUsername: string | null;
};

function filterChannelRows(rows: ChannelItemRowWithSource[], filter: ChannelItemSearchFilter): ChannelItemRowWithSource[] {
  const sourceQ = normQuery(filter.source);
  const symbolQ = normQuery(filter.symbol);
  const textQ = normQuery(filter.query);

  let candidates = rows.filter((row) => matchesMediaKind(row.mediaType, filter.mediaKind));

  if (sourceQ) {
    candidates = candidates.filter((row) => {
      const name = normQuery(row.sourceName);
      const handle = normQuery(row.sourceUsername);
      const raw = normQuery(row.rawText);
      return name.includes(sourceQ) || handle.includes(sourceQ) || raw.includes(`@${sourceQ}`);
    });
  }

  if (symbolQ) {
    const exact = candidates.filter(
      (row) =>
        (row.primarySymbol && normQuery(row.primarySymbol) === symbolQ) ||
        row.symbols.some((s) => normQuery(s) === symbolQ),
    );
    candidates =
      exact.length > 0
        ? exact
        : candidates.filter(
            (row) =>
              (row.primarySymbol && normQuery(row.primarySymbol).includes(symbolQ)) ||
              row.symbols.some((s) => normQuery(s).includes(symbolQ)),
          );
  }

  if (textQ) {
    candidates = candidates.filter(
      (row) =>
        normQuery(row.sourceName).includes(textQ) ||
        normQuery(row.sourceUsername).includes(textQ) ||
        normQuery(row.summary).includes(textQ) ||
        normQuery(row.rawText).includes(textQ) ||
        normQuery(row.primarySymbol).includes(textQ) ||
        row.symbols.some((s) => normQuery(s).includes(textQ)),
    );
  }

  return filter.limit ? candidates.slice(0, filter.limit) : candidates;
}

/** Searches recent non-noise channel items by source/analyst, symbol, keyword, or media kind regardless of the active cursor window. */
export async function searchChannelItems(ctx: WorkspaceCtx, filter: ChannelItemSearchFilter) {
  const rows = await ctx.db
    .select({
      item: channelItem,
      sourceName: signalSource.name,
      sourceUsername: signalSource.username,
    })
    .from(channelItem)
    .leftJoin(signalSource, and(eq(signalSource.id, channelItem.sourceId), eq(signalSource.organizationId, ctx.organizationId)))
    .where(and(eq(channelItem.organizationId, ctx.organizationId), ne(channelItem.kind, "noise")))
    .orderBy(desc(channelItem.publishedAt))
    .limit(200);

  const mapped: ChannelItemRowWithSource[] = rows.map(({ item, sourceName, sourceUsername }) => ({
    ...item,
    sourceName: sourceName ?? "منبع نامشخص",
    sourceUsername: sourceUsername ?? null,
  }));

  return filterChannelRows(mapped, filter);
}

/** Finds the most recent non-noise channel item matching any combination of symbol, source, query, and mediaKind. */
export async function findLatestChannelItem(ctx: WorkspaceCtx, filter: ChannelItemSearchFilter) {
  const matches = await searchChannelItems(ctx, { ...filter, limit: 1 });
  return matches[0] ?? null;
}

/** Finds the most recent non-noise channel item mentioning a symbol, regardless of the active /today cursor window. */
export async function findLatestChannelItemBySymbol(ctx: WorkspaceCtx, symbol: string) {
  const target = normalizeFa(symbol);
  if (!target) return null;
  return findLatestChannelItem(ctx, { symbol: target });
}

/** Persists an on-demand audio transcript onto a workspace-scoped channel item's rawText so future reads don't re-transcribe. */
export async function appendChannelItemTranscript(ctx: WorkspaceCtx, itemId: string, transcript: string): Promise<string | null> {
  const clean = transcript.trim();
  if (!clean) return null;
  const [existing] = await ctx.db
    .select({ id: channelItem.id, rawText: channelItem.rawText })
    .from(channelItem)
    .where(and(eq(channelItem.id, itemId), eq(channelItem.organizationId, ctx.organizationId)))
    .limit(1);
  if (!existing) return null;
  const nextRawText = appendAudioTranscript(existing.rawText, clean);
  if (nextRawText === existing.rawText) return nextRawText;
  await ctx.db
    .update(channelItem)
    .set({ rawText: nextRawText })
    .where(and(eq(channelItem.id, itemId), eq(channelItem.organizationId, ctx.organizationId)));
  return nextRawText;
}

function serializeBasePositions(positions: BaseBranchPosition[]) {
  return positions.map((p) => ({
    insCode: p.insCode,
    symbol: p.symbol,
    quantity: p.quantity.toString(),
    avgPriceRial: p.avgPriceRial.toString(),
  }));
}

function parseBasePositions(raw: unknown): BaseBranchPosition[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const e = entry as Record<string, unknown>;
    if (typeof e.symbol !== "string") return [];
    return [
      {
        insCode: typeof e.insCode === "string" ? e.insCode : null,
        symbol: e.symbol,
        quantity: BigInt(String(e.quantity ?? "0")),
        avgPriceRial: BigInt(String(e.avgPriceRial ?? "0")),
      },
    ];
  });
}

/** Forks a new shadow branch from current `main` holdings & cash, or starts with a custom virtual cash budget. */
export async function forkBranchFromMain(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  input: {
    name: string;
    description?: string;
    sourceId?: string | null;
    allocationMode?: BranchAllocationMode;
    allocationValue?: bigint;
    customVirtualCashRial?: bigint | null;
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  let baseCashRial = input.customVirtualCashRial ?? 0n;
  let basePositions: BaseBranchPosition[] = [];

  if (input.customVirtualCashRial === undefined || input.customVirtualCashRial === null) {
    const accounts = await listAccounts(ctx);
    if (accounts.length > 0) {
      const overview = await portfolioOverview(ctx, sources, accounts.map((a) => a.id), now);
      baseCashRial = overview.totals.cashRial;
      basePositions = overview.rows.map((row) => ({
        insCode: row.insCode,
        symbol: row.symbol,
        quantity: row.quantity,
        avgPriceRial: row.priceRial ?? row.avgPriceRial,
      }));
    }
  }

  const [created] = await ctx.db
    .insert(portfolioBranch)
    .values({
      organizationId: ctx.organizationId,
      name: input.name.trim(),
      description: (input.description ?? "").trim(),
      sourceId: input.sourceId ?? null,
      forkedOn: tehranDate(now),
      baseCashRial,
      basePositions: serializeBasePositions(basePositions),
      allocationMode: input.allocationMode ?? "percent_of_equity",
      allocationValue: input.allocationValue ?? 10n,
      active: true,
      createdBy: ctx.userId,
    })
    .returning();
  return created;
}

export async function deleteBranch(ctx: WorkspaceCtx, branchId: string) {
  await ctx.db
    .delete(portfolioBranch)
    .where(and(eq(portfolioBranch.id, branchId), eq(portfolioBranch.organizationId, ctx.organizationId)));
}

/** Applies a virtual buy or sell to a shadow branch, computing share quantity from branch policy if omitted. */
export async function applySignalToBranch(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  input: {
    branchId: string;
    channelItemId?: string | null;
    side: "buy" | "sell";
    symbol: string;
    insCode?: string | null;
    priceRial?: bigint | null;
    quantity?: bigint | null;
    occurredOn?: string;
    note?: string;
  },
) {
  const [branch] = await ctx.db
    .select()
    .from(portfolioBranch)
    .where(and(eq(portfolioBranch.id, input.branchId), eq(portfolioBranch.organizationId, ctx.organizationId)));
  if (!branch) throw new Error("شاخه پیدا نشد.");

  const symbol = normalizeFa(input.symbol);
  let insCode = input.insCode ?? null;
  let priceRial = input.priceRial ?? null;
  let stopLossRial: bigint | null = null;

  if (input.channelItemId) {
    const [sig] = await ctx.db
      .select()
      .from(channelItem)
      .where(and(eq(channelItem.id, input.channelItemId), eq(channelItem.organizationId, ctx.organizationId)));
    if (sig) {
      insCode ??= sig.primaryInsCode;
      priceRial ??= sig.entryPriceRial;
      stopLossRial = sig.stopLossRial;
    }
  }

  if (!insCode) {
    const match = await resolveSymbol(sources, symbol).catch(() => ({ status: "unresolved" as const }));
    if (match.status !== "unresolved") insCode = match.insCode;
  }
  if (!priceRial && insCode) {
    const quote = await sources.tsetmc.quote(insCode).catch(() => null);
    if (quote && quote.closeRial > 0n) priceRial = quote.closeRial;
  }
  if (!priceRial || priceRial <= 0n) throw new Error("قیمت سهم برای اعمال روی شاخه مشخص نیست.");

  const existingActions = await ctx.db
    .select()
    .from(branchAction)
    .where(eq(branchAction.branchId, branch.id))
    .orderBy(asc(branchAction.occurredOn), asc(branchAction.createdAt));

  const state = evaluateBranch({
    baseCashRial: branch.baseCashRial,
    basePositions: parseBasePositions(branch.basePositions),
    actions: existingActions,
    pricesBySymbol: new Map([[symbol, priceRial]]),
  });

  let quantity = input.quantity ?? null;
  if (!quantity || quantity <= 0n) {
    if (input.side === "buy") {
      quantity = computeVirtualQuantity({
        allocationMode: branch.allocationMode,
        allocationValue: branch.allocationValue,
        branchEquityRial: state.netWorthRial,
        branchCashRial: state.cashRial,
        priceRial,
        stopLossRial,
      });
      if (quantity <= 0n) throw new Error("نقدینگی این شاخه برای خرید مجازی کافی نیست.");
    } else {
      const held = state.positions.find((p) => p.symbol === symbol);
      if (!held || held.quantity <= 0n) throw new Error(`سهم ${symbol} در این شاخه وجود ندارد.`);
      quantity = held.quantity;
    }
  }

  // Only keep insCode FK if present in local instrument table
  let safeInsCode: string | null = insCode;
  if (safeInsCode) {
    const [exists] = await ctx.db.select({ insCode: instrument.insCode }).from(instrument).where(eq(instrument.insCode, safeInsCode));
    if (!exists) safeInsCode = null;
  }

  const [created] = await ctx.db
    .insert(branchAction)
    .values({
      organizationId: ctx.organizationId,
      branchId: branch.id,
      channelItemId: input.channelItemId ?? null,
      side: input.side,
      insCode: safeInsCode,
      symbol,
      occurredOn: input.occurredOn ?? tehranDate(),
      quantity,
      priceRial,
      note: input.note?.trim() || null,
    })
    .returning();

  return created;
}

/** Merges (cherry-picks) a channel signal or branch action into `main` as a PENDING trade_import proposal (ADR 0002). */
export async function mergeSignalToMainProposal(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  input: {
    accountId: string;
    channelItemId?: string | null;
    branchActionId?: string | null;
    side: "buy" | "sell";
    symbol: string;
    quantity: bigint;
    priceRial: bigint;
    date?: string;
    note?: string;
  },
) {
  const created = await createTradeImportProposal(ctx, sources, {
    accountId: input.accountId,
    source: "agent",
    trades: [
      {
        symbol: normalizeFa(input.symbol),
        side: input.side,
        date: input.date ?? tehranDate(),
        quantity: input.quantity,
        priceRial: input.priceRial,
        note: input.note || "ادغام سیگنال کانال در سبد اصلی",
      },
    ],
  });

  if (input.branchActionId) {
    await ctx.db
      .update(branchAction)
      .set({ mergedProposalId: created.id })
      .where(and(eq(branchAction.id, input.branchActionId), eq(branchAction.organizationId, ctx.organizationId)));
  }

  return created;
}

/** Full Phase 5 dashboard: inbox channels, context cursor, active items, evaluated Git branches, scorecards, and conflict radar. */
export async function channelsDashboard(ctx: WorkspaceCtx, sources: MarketSources, now = new Date()) {
  const [inboxChannels, cursor, activeItems, allRawItems, branchRows, actionRows, accounts] = await Promise.all([
    listInboxChannels(ctx),
    getContextCursor(ctx),
    listActiveChannelItems(ctx, now),
    ctx.db
      .select({ item: channelItem, sourceName: signalSource.name })
      .from(channelItem)
      .leftJoin(signalSource, eq(signalSource.id, channelItem.sourceId))
      .where(eq(channelItem.organizationId, ctx.organizationId))
      .orderBy(desc(channelItem.publishedAt))
      .limit(200),
    ctx.db
      .select()
      .from(portfolioBranch)
      .where(eq(portfolioBranch.organizationId, ctx.organizationId))
      .orderBy(desc(portfolioBranch.createdAt)),
    ctx.db
      .select()
      .from(branchAction)
      .where(eq(branchAction.organizationId, ctx.organizationId))
      .orderBy(asc(branchAction.occurredOn), asc(branchAction.createdAt)),
    listAccounts(ctx),
  ]);

  const mainOverview = accounts.length > 0 ? await portfolioOverview(ctx, sources, accounts.map((a) => a.id), now) : null;
  const pricesBySymbol = new Map<string, bigint>();
  if (mainOverview) {
    for (const row of mainOverview.rows) {
      if (row.priceRial) pricesBySymbol.set(normalizeFa(row.symbol), row.priceRial);
    }
  }

  // Refresh latest quotes & load daily price history for all referenced instruments
  const extraInsCodes = new Set<string>();
  for (const { item } of allRawItems) if (item.primaryInsCode) extraInsCodes.add(item.primaryInsCode);
  for (const action of actionRows) if (action.insCode) extraInsCodes.add(action.insCode);
  for (const branch of branchRows) {
    for (const pos of parseBasePositions(branch.basePositions)) if (pos.insCode) extraInsCodes.add(pos.insCode);
  }

  const instrumentBySymbol = new Map<string, SignalInstrumentMeta>();
  const quotesBySymbol = new Map<string, SignalDailyQuote[]>();

  if (extraInsCodes.size > 0) {
    const codeList = [...extraInsCodes];
    let earliestSignalDate = tehranDate(now);
    for (const { item } of allRawItems) {
      if (item.kind !== "signal_buy" && item.kind !== "signal_sell") continue;
      const d = tehranDate(item.publishedAt);
      if (d < earliestSignalDate) earliestSignalDate = d;
    }
    const historyFrom = shiftIsoDate(earliestSignalDate, -5);

    const [insts, quotes] = await Promise.all([
      ctx.db
        .select({
          insCode: instrument.insCode,
          symbol: instrument.symbol,
          market: instrument.market,
          kind: instrument.kind,
          name: instrument.name,
          boardCode: instrument.boardCode,
        })
        .from(instrument)
        .where(inArray(instrument.insCode, codeList)),
      refreshQuotes(ctx.db, sources, codeList, now).catch(() => []),
    ]);

    const symbolByCode = new Map<string, string>();
    for (const inst of insts) {
      const sym = normalizeFa(inst.symbol);
      symbolByCode.set(inst.insCode, sym);
      instrumentBySymbol.set(sym, {
        market: inst.market,
        kind: inst.kind,
        name: inst.name,
        symbol: sym,
        boardCode: inst.boardCode,
      });
    }
    for (const q of quotes) {
      const sym = symbolByCode.get(q.insCode);
      if (sym && q.closeRial > 0n) pricesBySymbol.set(sym, q.closeRial);
    }

    const historyRows = await storedHistory(ctx.db, codeList, historyFrom).catch(() => []);
    for (const row of historyRows) {
      const sym = symbolByCode.get(row.insCode);
      if (!sym) continue;
      const list = quotesBySymbol.get(sym) ?? [];
      list.push({
        tradeDate: row.tradeDate,
        closeRial: row.closeRial,
        lastRial: row.lastRial,
        yesterdayRial: row.yesterdayRial,
      });
      quotesBySymbol.set(sym, list);
    }
  }

  const actionsByBranch = new Map<string, typeof actionRows>();
  for (const act of actionRows) actionsByBranch.set(act.branchId, [...(actionsByBranch.get(act.branchId) ?? []), act]);

  const branches = branchRows.map((branch) => {
    const actions = actionsByBranch.get(branch.id) ?? [];
    const evaluation = evaluateBranch({
      baseCashRial: branch.baseCashRial,
      basePositions: parseBasePositions(branch.basePositions),
      actions,
      pricesBySymbol,
    });
    return { ...branch, actions, evaluation };
  });

  const scoreItems: SignalScoreItem[] = allRawItems.map(({ item, sourceName }) => {
    const sym = item.primarySymbol ? normalizeFa(item.primarySymbol) : null;
    return {
      id: item.id,
      sourceId: item.sourceId,
      sourceName: sourceName ?? "منبع نامشخص",
      kind: item.kind,
      primarySymbol: sym,
      entryPriceRial: item.entryPriceRial,
      targetPriceRial: item.targetPriceRial,
      stopLossRial: item.stopLossRial,
      outcomeStatus: item.outcomeStatus,
      outcomePriceRial: item.outcomePriceRial,
      publishedAt: item.publishedAt,
      instrument: sym ? instrumentBySymbol.get(sym) ?? null : null,
    };
  });

  const marketCtx = { quotesBySymbol, instrumentBySymbol, now };
  const scorecards = computeSourceScorecards(scoreItems, pricesBySymbol, marketCtx);
  const radar = detectConsensusAndConflicts(scoreItems, 7, now);

  const enrichedActiveItems = activeItems.map((item) => {
    if (item.kind !== "signal_buy" && item.kind !== "signal_sell") {
      return { ...item, evaluation: null };
    }
    const sym = item.primarySymbol ? normalizeFa(item.primarySymbol) : null;
    const evaluation = evaluateSignalLifecycle(
      {
        kind: item.kind,
        primarySymbol: sym,
        entryPriceRial: item.entryPriceRial,
        outcomeStatus: item.outcomeStatus,
        outcomePriceRial: item.outcomePriceRial,
        publishedAt: item.publishedAt,
      },
      {
        quotes: sym ? quotesBySymbol.get(sym) : undefined,
        latestPrice: sym ? pricesBySymbol.get(sym) ?? null : null,
        instrument: sym ? instrumentBySymbol.get(sym) ?? null : null,
        now,
      },
    );
    return { ...item, evaluation };
  });

  return {
    inboxChannels,
    cursor,
    activeItems: enrichedActiveItems,
    branches,
    scorecards,
    radar,
    mainNetWorthRial: mainOverview?.totals.netWorthRial ?? 0n,
  };
}

/** Daily worker check: updates activated open signals whose target or stop-loss was reached after a post-signal close. */
export async function checkSignalTargetsAndStops(db: Db, sources: MarketSources, now = new Date()) {
  const openSignals = await db
    .select({ item: channelItem, sourceName: signalSource.name })
    .from(channelItem)
    .leftJoin(signalSource, eq(signalSource.id, channelItem.sourceId))
    .where(and(eq(channelItem.outcomeStatus, "open"), inArray(channelItem.kind, ["signal_buy", "signal_sell"])));

  const candidateSignals = openSignals.filter(
    ({ item }) => item.primaryInsCode && (item.targetPriceRial || item.stopLossRial),
  );
  if (candidateSignals.length === 0) return [];

  const insCodes = [...new Set(candidateSignals.map(({ item }) => item.primaryInsCode!))];
  let earliestDate = tehranDate(now);
  for (const { item } of candidateSignals) {
    const d = tehranDate(item.publishedAt);
    if (d < earliestDate) earliestDate = d;
  }

  const [instRows] = await Promise.all([
    db
      .select({
        insCode: instrument.insCode,
        symbol: instrument.symbol,
        market: instrument.market,
        kind: instrument.kind,
        name: instrument.name,
        boardCode: instrument.boardCode,
      })
      .from(instrument)
      .where(inArray(instrument.insCode, insCodes)),
    refreshQuotes(db, sources, insCodes, now).catch(() => []),
  ]);

  const instByCode = new Map<string, SignalInstrumentMeta>();
  for (const inst of instRows) {
    instByCode.set(inst.insCode, {
      market: inst.market,
      kind: inst.kind,
      name: inst.name,
      symbol: normalizeFa(inst.symbol),
      boardCode: inst.boardCode,
    });
  }

  const historyRows = await storedHistory(db, insCodes, shiftIsoDate(earliestDate, -5)).catch(() => []);
  const quotesByCode = new Map<string, SignalDailyQuote[]>();
  for (const row of historyRows) {
    const list = quotesByCode.get(row.insCode) ?? [];
    list.push({
      tradeDate: row.tradeDate,
      closeRial: row.closeRial,
      lastRial: row.lastRial,
      yesterdayRial: row.yesterdayRial,
    });
    quotesByCode.set(row.insCode, list);
  }

  const triggered: { organizationId: string; symbol: string; sourceName: string; hit: "hit_target" | "hit_stop"; priceRial: bigint }[] = [];
  const today = tehranDate(now);

  for (const { item, sourceName } of candidateSignals) {
    const insCode = item.primaryInsCode!;
    const quotes = quotesByCode.get(insCode);
    if (!quotes || quotes.length === 0) continue;

    const ev = evaluateSignalLifecycle(
      {
        kind: item.kind,
        primarySymbol: item.primarySymbol,
        entryPriceRial: item.entryPriceRial,
        outcomeStatus: item.outcomeStatus,
        outcomePriceRial: item.outcomePriceRial,
        publishedAt: item.publishedAt,
      },
      {
        quotes,
        instrument: instByCode.get(insCode) ?? null,
        now,
      },
    );
    // Do not close signals that have not entered yet (waiting_entry) or have no post-signal close (awaiting_market).
    if (!ev.evaluated || ev.status !== "open" || !ev.refPriceRial || ev.refPriceRial <= 0n) continue;

    const closeRial = ev.refPriceRial;
    let hit: "hit_target" | "hit_stop" | null = null;
    if (item.kind === "signal_buy") {
      if (item.targetPriceRial && closeRial >= item.targetPriceRial) hit = "hit_target";
      else if (item.stopLossRial && closeRial <= item.stopLossRial) hit = "hit_stop";
    } else {
      if (item.targetPriceRial && closeRial <= item.targetPriceRial) hit = "hit_target";
      else if (item.stopLossRial && closeRial >= item.stopLossRial) hit = "hit_stop";
    }
    if (!hit) continue;

    await db
      .update(channelItem)
      .set({ outcomeStatus: hit, outcomePriceRial: closeRial, outcomeDate: today })
      .where(eq(channelItem.id, item.id));

    triggered.push({
      organizationId: item.organizationId,
      symbol: item.primarySymbol ?? insCode,
      sourceName: sourceName ?? "کانال",
      hit,
      priceRial: closeRial,
    });
  }

  return triggered;
}
