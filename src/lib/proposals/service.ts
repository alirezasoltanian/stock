import { and, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";

import { capitalSource, entitlement, feeRate, instrument, proposal } from "@/db/schema";
import type { Db } from "@/db/types";
import { analyzeTradeBatchReadiness, type TradeBatchReadiness } from "@/lib/capital/advisor";
import { loadCapitalEntriesForAccounts } from "@/lib/capital/allocations";
import { inferCashMoveBatchAllocations, inferTradeBatchAllocations } from "@/lib/capital/infer";
import {
  findCapitalSourceByName,
  getOrCreateCapitalSource,
  recordBrokerTransfer,
  recordSourceReallocation,
  settleSourceCashWithUnallocated,
  type EntryAllocationInput,
  type SourceCashSettlementKind,
} from "@/lib/capital/service";
import { computeFees, type FeeRateRow } from "@/lib/fees/calculate";
import { formatNumberFa, formatToman } from "@/lib/format";
import {
  cashMovePayload,
  openingImportPayload,
  serializePayload,
  tradeImportPayload,
  transferPayload,
  type CashMovePayload,
  type OpeningImportPayload,
  type ProposalAllocationItem,
  type TradeImportPayload,
  type TransferPayload,
} from "@/lib/import/payload";
import { resolveSymbol } from "@/lib/import/resolve";
import { replay } from "@/lib/ledger/engine";
import { ensureInstrument } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { loadEvents, recordCashMove, recordOpeningBalance, recordTrade, type WorkspaceCtx } from "@/lib/portfolio/service";
import {
  appendTimeToNote,
  detectAccountTradeDuplicates,
  normalizeTradeTime,
} from "@/lib/proposals/duplicates";
import { formatQuantityFa, isCryptoInsCode, tradeValueRial } from "@/lib/quantity";

const LIFETIME_MS = 24 * 60 * 60 * 1000;

export class ProposalNotPendingError extends Error {
  constructor() {
    super("این پیشنهاد دیگر در انتظار تأیید نیست (قبلاً تأیید، رد یا منقضی شده است).");
    this.name = "ProposalNotPendingError";
  }
}

export type ImportRow = {
  symbol: string;
  description?: string;
  quantity: bigint;
  avgPriceRial: bigint;
  costRial: bigint;
  closeRial?: bigint;
  valueRial?: bigint;
  pendingBonus?: bigint;
  pendingRights?: bigint;
  excluded?: boolean;
  warning?: string;
};

/**
 * The broker shows a value net of sale costs (at most about 1%). If quantity x close is far from it,
 * the symbol or quantity was probably misread, so the member has to confirm the row.
 */
async function fetchLatestClose(sources: MarketSources, insCode: string): Promise<bigint | null> {
  try {
    if (isCryptoInsCode(insCode)) {
      if (!sources.nobitex?.quote) return null;
      return (await sources.nobitex.quote(insCode)).closeRial;
    }
    return (await sources.tsetmc.quote(insCode)).closeRial;
  } catch {
    return null;
  }
}

async function valueCheck(sources: MarketSources, insCode: string, quantity: bigint, valueRial: bigint) {
  const closeRial = await fetchLatestClose(sources, insCode);
  if (closeRial === null) return null;
  const gross = tradeValueRial(quantity, closeRial, insCode);
  if (gross === 0n) return null;
  const ratio = Number(valueRial) / Number(gross);
  if (ratio > 0.97 && ratio < 1.02) return null;
  return `ارزشی که کارگزاری نشان داده (${formatNumberFa(valueRial)} ریال) با تعداد × قیمت پایانی (${formatNumberFa(gross)} ریال) نمی‌خواند؛ نماد یا تعداد را چک کنید.`;
}

/** Matches each row to an instrument and stores the result as a pending proposal. */
export async function createOpeningImportProposal(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  input: {
    accountId: string;
    source: OpeningImportPayload["source"];
    date: string;
    cashRial: bigint | null;
    rows: ImportRow[];
    expectedTotalValueRial?: bigint | null;
    incremental?: boolean;
    warnings?: string[];
    fileKey?: string | null;
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const positions: OpeningImportPayload["positions"] = [];
  const entitlements: OpeningImportPayload["entitlements"] = [];
  const extraWarnings: string[] = [];

  // Check existing active positions in the account so importing a broker snapshot later never silently double-counts.
  const existingEvents = await loadEvents(ctx, [input.accountId]);
  const existingState = replay(existingEvents.map((e) => e.event));
  const reversedIds = new Set(existingEvents.flatMap((e) => (e.event.kind === "reversal" ? [e.event.reversesEntryId] : [])));
  const existingOpeningInsCodes = new Set(
    existingEvents
      .filter((e) => e.event.kind === "opening_position" && !reversedIds.has(e.event.id))
      .map((e) => (e.event.kind === "opening_position" ? e.event.insCode : "")),
  );
  let overlapCount = 0;

  for (const row of input.rows) {
    const match = await resolveSymbol(sources, row.symbol, row.description);
    const insCode = match.status === "unresolved" ? null : match.insCode;
    if (row.quantity > 0n) {
      const valueWarning = insCode && row.valueRial ? await valueCheck(sources, insCode, row.quantity, row.valueRial) : null;
      // A single look-alike suggestion is confirmed when the broker's own value matches that instrument.
      const confirmedByValue =
        match.status === "ambiguous" && match.candidates.length === 1 && Boolean(row.valueRial) && valueWarning === null;
      const status = confirmedByValue ? "resolved" : valueWarning && match.status === "resolved" ? "ambiguous" : match.status;
      let checkWarning: string | null = [row.warning ?? null, valueWarning].filter(Boolean).join(" ") || null;
      let excluded = Boolean(row.excluded);

      if (insCode) {
        const alreadyHeld = existingState.positions.get(insCode);
        const alreadyOpened = existingOpeningInsCodes.has(insCode);
        if (alreadyOpened) {
          overlapCount++;
          if (input.incremental) excluded = true;
          const msg = `موجودی اول‌دورهٔ ${row.symbol} قبلاً ثبت شده است؛ برای جلوگیری از تکرار بررسی کنید.`;
          checkWarning = checkWarning ? `${checkWarning} ${msg}` : msg;
        } else if (alreadyHeld && alreadyHeld.quantity > 0n) {
          overlapCount++;
          if (alreadyHeld.quantity === row.quantity) {
            excluded = true;
            const msg = `این نماد با همین تعداد (${formatQuantityFa(row.quantity, insCode)}) قبلاً در دفتر کل ثبت شده است و برای جلوگیری از تکرار کنار گذاشته شد.`;
            checkWarning = checkWarning ? `${checkWarning} ${msg}` : msg;
          } else {
            const diff = row.quantity - alreadyHeld.quantity;
            const diffHint =
              diff > 0n
                ? `اگر این تصویر کل پرتفوی فعلی است، فقط مابه‌التفاوت (${formatQuantityFa(diff, insCode)}) باید ثبت شود.`
                : `تعداد موجود در دفتر کل بیشتر از این تصویر است؛ قبل از تأیید بررسی کنید.`;
            const msg = `از ${row.symbol} قبلاً ${formatQuantityFa(alreadyHeld.quantity, insCode)} در دفتر کل ثبت شده است. ${diffHint}`;
            checkWarning = checkWarning ? `${checkWarning} ${msg}` : msg;
          }
        }
      }

      positions.push({
        symbol: row.symbol,
        description: row.description ?? "",
        status,
        insCode,
        name: match.status === "unresolved" ? "" : match.name,
        candidates:
          match.status === "ambiguous" ? match.candidates : status === "ambiguous" && match.status === "resolved" ? [{ insCode: match.insCode, name: match.name }] : [],
        checkWarning,
        quantity: row.quantity,
        avgPriceRial: row.avgPriceRial,
        costRial: row.costRial,
        closeRial: row.closeRial ?? null,
        valueRial: row.valueRial ?? null,
        excluded,
      });
    }
    if (row.pendingBonus && row.pendingBonus > 0n) entitlements.push({ symbol: row.symbol, insCode, kind: "bonus_shares", quantity: row.pendingBonus });
    if (row.pendingRights && row.pendingRights > 0n) entitlements.push({ symbol: row.symbol, insCode, kind: "rights", quantity: row.pendingRights });
  }

  if (overlapCount > 0) {
    extraWarnings.push(
      `${formatNumberFa(overlapCount)} نماد در این فهرست با دارایی‌های فعلی دفتر کل هم‌پوشانی داشت؛ ردیف‌های هم‌تعداد به‌صورت خودکار کنار گذاشته شدند و ردیف‌های متفاوت هشدار گرفته‌اند.`,
    );
  }

  const payload: OpeningImportPayload = {
    accountId: input.accountId,
    source: input.source,
    date: input.date,
    cashRial: input.cashRial,
    positions,
    entitlements,
    expectedTotalValueRial: input.expectedTotalValueRial ?? null,
    incremental: input.incremental ?? false,
    warnings: [...extraWarnings, ...(input.warnings ?? [])],
  };
  const sourceLabel =
    input.source === "mofid_excel"
      ? "خروجی اکسل مفید"
      : input.source === "agah_excel"
        ? "خروجی اکسل آگاه"
        : input.source === "agent"
          ? "دستیار"
          : "اسکرین‌شات";
  const titlePrefix = input.incremental ? "افزودن موجودی اول‌دوره" : "تراز افتتاحیه";
  const titleDetail =
    positions.length > 0
      ? `${formatNumberFa(positions.length)} نماد از ${sourceLabel}`
      : input.cashRial && input.cashRial > 0n
        ? `نقد ${formatToman(input.cashRial)} از ${sourceLabel}`
        : `۰ نماد از ${sourceLabel}`;
  const [row] = await ctx.db
    .insert(proposal)
    .values({
      organizationId: ctx.organizationId,
      kind: "opening_import",
      title: `${titlePrefix}: ${titleDetail}`,
      payload: serializePayload(payload),
      sourceFileKey: input.fileKey ?? null,
      createdBy: ctx.userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + LIFETIME_MS),
    })
    .returning();
  return row;
}

export type TradeImportRow = {
  symbol: string;
  side: "buy" | "sell";
  date: string;
  executedTime?: string | null;
  quantity: bigint;
  priceRial: bigint;
  feeRial?: bigint | null;
  taxRial?: bigint | null;
  strategyTags?: string[];
  allocations?: { capitalSourceId?: string | null; sourceName?: string; quantity: bigint }[];
  note?: string;
};

/** Flags execution prices that look wildly off from the latest close (e.g. toman typed instead of rial). */
async function priceCheck(sources: MarketSources, insCode: string, priceRial: bigint) {
  const closeRial = await fetchLatestClose(sources, insCode);
  if (closeRial === null || closeRial <= 0n) return null;
  const ratio = Number(priceRial) / Number(closeRial);
  if (ratio >= 0.7 && ratio <= 1.35) return null;
  return `قیمت معامله (${formatNumberFa(priceRial)} ریال) با آخرین قیمت پایانی (${formatNumberFa(closeRial)} ریال) اختلاف زیادی دارد؛ ریال/تومان یا عدد را چک کنید.`;
}

/** Runs deterministic readiness checks (missing holdings on sells, cash deficits, source splits) for a trade batch. */
export async function inspectTradeBatchReadiness(
  ctx: WorkspaceCtx,
  accountId: string,
  trades: {
    symbol: string;
    insCode: string | null;
    side: "buy" | "sell";
    date: string;
    quantity: bigint;
    priceRial: bigint;
    feeRial?: bigint | null;
    taxRial?: bigint | null;
    allocations?: { capitalSourceId: string | null; sourceName: string; quantity: bigint | null }[];
    excluded?: boolean;
  }[],
): Promise<TradeBatchReadiness> {
  const insCodesMissingFees = [
    ...new Set(
      trades
        .filter((t) => !t.excluded && t.insCode && (t.feeRial == null || (t.side === "sell" && t.taxRial == null)))
        .map((t) => t.insCode!),
    ),
  ];

  const [loaded, sourceRows, instRows, feeRateRows] = await Promise.all([
    loadCapitalEntriesForAccounts(ctx.db, ctx.organizationId, [accountId]),
    ctx.db
      .select({ id: capitalSource.id, name: capitalSource.name })
      .from(capitalSource)
      .where(eq(capitalSource.organizationId, ctx.organizationId)),
    insCodesMissingFees.length > 0
      ? ctx.db
          .select({ insCode: instrument.insCode, market: instrument.market, kind: instrument.kind })
          .from(instrument)
          .where(inArray(instrument.insCode, insCodesMissingFees))
      : Promise.resolve([]),
    insCodesMissingFees.length > 0 ? ctx.db.select().from(feeRate) : Promise.resolve([]),
  ]);

  const instByCode = new Map(instRows.map((row) => [row.insCode, row]));
  const rates: FeeRateRow[] = feeRateRows.map((row) => ({ ...row, rate: String(row.rate) }));

  const enrichedTrades = trades.map((trade) => {
    if (trade.excluded || !trade.insCode) return trade;
    if (trade.feeRial != null && (trade.side === "buy" || trade.taxRial != null)) return trade;
    const inst = instByCode.get(trade.insCode);
    if (!inst) return trade;
    const computed = computeFees(
      {
        market: inst.market,
        kind: inst.kind,
        side: trade.side,
        valueRial: tradeValueRial(trade.quantity, trade.priceRial, trade.insCode),
        on: trade.date,
      },
      rates,
    );
    return {
      ...trade,
      feeRial: trade.feeRial ?? computed.feeRial,
      taxRial: trade.taxRial ?? (trade.side === "sell" ? computed.taxRial : 0n),
    };
  });

  const sourceNameById = new Map(sourceRows.map((row) => [row.id, row.name]));
  return analyzeTradeBatchReadiness({
    entries: loaded.entries,
    allocations: loaded.allocations,
    reallocations: loaded.reallocations,
    accountId,
    sourceNameById,
    trades: enrichedTrades,
  });
}

/** Matches each trade to an instrument and stores the batch as a pending proposal. */
export async function createTradeImportProposal(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  input: {
    accountId: string;
    source: TradeImportPayload["source"];
    trades: TradeImportRow[];
    warnings?: string[];
    fileKey?: string | null;
    now?: Date;
  },
) {
  if (input.trades.length === 0) throw new Error("هیچ معامله‌ای برای ثبت پیشنهاد وجود ندارد.");
  const now = input.now ?? new Date();
  const trades: TradeImportPayload["trades"] = [];

  for (const row of input.trades) {
    const match = await resolveSymbol(sources, row.symbol);
    const insCode = match.status === "unresolved" ? null : match.insCode;
    const checkWarning = insCode ? await priceCheck(sources, insCode, row.priceRial) : null;
    const status = checkWarning && match.status === "resolved" ? "ambiguous" : match.status;
    trades.push({
      symbol: row.symbol,
      status,
      insCode,
      name: match.status === "unresolved" ? "" : match.name,
      candidates:
        match.status === "ambiguous"
          ? match.candidates
          : status === "ambiguous" && match.status === "resolved"
            ? [{ insCode: match.insCode, name: match.name }]
            : [],
      side: row.side,
      date: row.date,
      executedTime: normalizeTradeTime(row.executedTime),
      quantity: row.quantity,
      priceRial: row.priceRial,
      feeRial: row.feeRial ?? null,
      taxRial: row.taxRial ?? null,
      strategyTags: row.strategyTags ?? [],
      allocations: (row.allocations ?? []).map((slice) => ({
        capitalSourceId: slice.capitalSourceId ?? null,
        sourceName: slice.sourceName ?? "",
        quantity: slice.quantity,
        amountRial: null,
      })),
      note: row.note ?? "",
      checkWarning,
      duplicateWarning: null,
      excluded: false,
    });
  }

  const [inferred, duplicateCheck] = await Promise.all([
    inferTradeBatchAllocations(ctx, input.accountId, trades),
    detectAccountTradeDuplicates(
      ctx,
      input.accountId,
      trades.map((trade, index) => ({
        index,
        insCode: trade.insCode,
        symbol: trade.symbol,
        side: trade.side,
        date: trade.date,
        quantity: trade.quantity,
        priceRial: trade.priceRial,
        executedTime: trade.executedTime,
        note: trade.note,
        excluded: trade.excluded,
      })),
      { now },
    ),
  ]);
  const readiness = await inspectTradeBatchReadiness(ctx, input.accountId, inferred.trades);
  const warnings = [
    ...(duplicateCheck.summaryWarning ? [duplicateCheck.summaryWarning] : []),
    ...readiness.warnings,
    ...(input.warnings ?? []),
    ...inferred.warnings,
  ];
  const payload: TradeImportPayload = {
    accountId: input.accountId,
    source: input.source,
    trades: inferred.trades.map((trade, index) => ({
      ...trade,
      duplicateWarning: duplicateCheck.matches.get(index)?.message ?? null,
      allocations: trade.allocations.map((slice) => ({
        capitalSourceId: slice.capitalSourceId,
        sourceName: slice.sourceName,
        quantity: slice.quantity,
        amountRial: null,
      })),
    })),
    warnings,
  };
  const title =
    trades.length === 1
      ? `${trades[0].side === "buy" ? "خرید" : "فروش"} ${formatQuantityFa(trades[0].quantity, trades[0].insCode)} ${trades[0].symbol}`
      : `ثبت ${formatNumberFa(trades.length)} معامله از ${input.source === "screenshot" ? "اسکرین‌شات" : "دستیار"}`;

  const [row] = await ctx.db
    .insert(proposal)
    .values({
      organizationId: ctx.organizationId,
      kind: "trade_import",
      title,
      payload: serializePayload(payload),
      sourceFileKey: input.fileKey ?? null,
      createdBy: ctx.userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + LIFETIME_MS),
    })
    .returning();
  return row;
}

export type CashMoveRow = {
  kind: "deposit" | "withdrawal" | "dividend";
  date: string;
  amountRial: bigint;
  insCode?: string | null;
  strategyTags?: string[];
  allocations?: { capitalSourceId?: string | null; sourceName?: string; amountRial: bigint }[];
  note?: string;
};

const cashMoveKindLabels: Record<CashMoveRow["kind"], string> = {
  deposit: "واریز",
  withdrawal: "برداشت",
  dividend: "سود نقدی",
};

/** Stores one or more cash movements (deposit, withdrawal, dividend) as a pending proposal. */
export async function createCashMoveProposal(
  ctx: WorkspaceCtx,
  input: {
    accountId: string;
    source: CashMovePayload["source"];
    moves: CashMoveRow[];
    warnings?: string[];
    now?: Date;
  },
) {
  if (input.moves.length === 0) throw new Error("هیچ جابه‌جایی نقدی برای ثبت پیشنهاد وجود ندارد.");
  for (const move of input.moves) {
    if (move.amountRial <= 0n) throw new Error("مبلغ جابه‌جایی نقد باید بیشتر از صفر باشد.");
  }
  const now = input.now ?? new Date();
  const inferred = await inferCashMoveBatchAllocations(ctx, input.accountId, input.moves);
  const payload: CashMovePayload = {
    accountId: input.accountId,
    source: input.source,
    moves: inferred.moves.map((move) => ({
      kind: move.kind,
      date: move.date,
      amountRial: move.amountRial,
      insCode: move.insCode ?? null,
      strategyTags: move.strategyTags ?? [],
      allocations: move.allocations.map((slice) => ({
        capitalSourceId: slice.capitalSourceId,
        sourceName: slice.sourceName,
        quantity: null,
        amountRial: slice.amountRial,
      })),
      note: move.note ?? "",
      excluded: false,
    })),
    warnings: [...(input.warnings ?? []), ...inferred.warnings],
  };
  const title =
    payload.moves.length === 1
      ? `${cashMoveKindLabels[payload.moves[0].kind]} ${formatToman(payload.moves[0].amountRial)}`
      : `ثبت ${formatNumberFa(payload.moves.length)} جابه‌جایی نقد`;

  const [row] = await ctx.db
    .insert(proposal)
    .values({
      organizationId: ctx.organizationId,
      kind: "cash_move",
      title,
      payload: serializePayload(payload),
      sourceFileKey: null,
      createdBy: ctx.userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + LIFETIME_MS),
    })
    .returning();
  return row;
}

/** Creates a proposal for an inter-broker transfer (cash/shares) or an internal reallocation between capital sources. */
export async function createTransferProposal(
  ctx: WorkspaceCtx,
  sourcesApi: MarketSources,
  input: {
    transferKind: TransferPayload["transferKind"];
    fromAccountId: string;
    toAccountId?: string | null;
    date: string;
    arrivalDate?: string | null;
    symbol?: string;
    insCode?: string | null;
    quantity?: bigint | null;
    amountRial?: bigint | null;
    fromSourceId?: string | null;
    fromSourceName?: string;
    toSourceId?: string | null;
    toSourceName?: string;
    allocations?: { capitalSourceId?: string | null; sourceName?: string; quantity?: bigint | null; amountRial?: bigint | null }[];
    note?: string;
    warnings?: string[];
    source?: "agent" | "manual";
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  let insCode = input.insCode ?? null;
  let symbol = input.symbol ?? "";
  if ((input.transferKind === "broker_share" || input.transferKind === "source_share") && !insCode && symbol) {
    const match = await resolveSymbol(sourcesApi, symbol);
    if (match.status !== "unresolved") {
      insCode = match.insCode;
      symbol = match.name || symbol;
    }
  }

  let fromSourceId = input.fromSourceId ?? null;
  let toSourceId = input.toSourceId ?? null;
  if (!fromSourceId && input.fromSourceName?.trim()) {
    fromSourceId = (await findCapitalSourceByName(ctx, input.fromSourceName))?.id ?? null;
  }
  if (!toSourceId && input.toSourceName?.trim()) {
    toSourceId = (await findCapitalSourceByName(ctx, input.toSourceName))?.id ?? null;
  }

  const payload: TransferPayload = {
    accountId: input.fromAccountId,
    transferKind: input.transferKind,
    fromAccountId: input.fromAccountId,
    toAccountId: input.toAccountId ?? null,
    date: input.date,
    arrivalDate: input.arrivalDate ?? null,
    symbol,
    insCode,
    quantity: input.quantity ?? null,
    amountRial: input.amountRial ?? null,
    fromSourceId,
    fromSourceName: input.fromSourceName ?? "",
    toSourceId,
    toSourceName: input.toSourceName ?? "",
    allocations: (input.allocations ?? []).map((slice) => ({
      capitalSourceId: slice.capitalSourceId ?? null,
      sourceName: slice.sourceName ?? "",
      quantity: slice.quantity ?? null,
      amountRial: slice.amountRial ?? null,
    })),
    note: input.note ?? "",
    warnings: input.warnings ?? [],
    source: input.source ?? "agent",
  };

  const title =
    input.transferKind === "broker_cash"
      ? `انتقال نقد ${formatToman(input.amountRial ?? 0n)} بین کارگزاری`
      : input.transferKind === "broker_share"
        ? `تغییر کارگزار ناظر ${formatQuantityFa(input.quantity ?? 0n, insCode)} ${symbol}`
        : input.transferKind === "source_cash"
          ? `انتقال داخلی نقد ${formatToman(input.amountRial ?? 0n)} بین منابع`
          : `انتقال داخلی ${formatQuantityFa(input.quantity ?? 0n, insCode)} ${symbol} بین منابع`;

  const [row] = await ctx.db
    .insert(proposal)
    .values({
      organizationId: ctx.organizationId,
      kind: "transfer",
      title,
      payload: serializePayload(payload),
      sourceFileKey: null,
      createdBy: ctx.userId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + LIFETIME_MS),
    })
    .returning();
  return row;
}

export async function getProposal(ctx: WorkspaceCtx, id: string) {
  const [row] = await ctx.db
    .select()
    .from(proposal)
    .where(and(eq(proposal.id, id), eq(proposal.organizationId, ctx.organizationId)));
  if (!row) throw new Error("Proposal not found in this workspace");
  if (row.kind === "trade_import") {
    return { ...row, kind: "trade_import" as const, payload: tradeImportPayload.parse(row.payload) };
  }
  if (row.kind === "cash_move") {
    return { ...row, kind: "cash_move" as const, payload: cashMovePayload.parse(row.payload) };
  }
  if (row.kind === "transfer") {
    return { ...row, kind: "transfer" as const, payload: transferPayload.parse(row.payload) };
  }
  return { ...row, kind: "opening_import" as const, payload: openingImportPayload.parse(row.payload) };
}

export type ProposalSummary = {
  id: string;
  kind: "opening_import" | "trade_import" | "cash_move" | "transfer";
  title: string;
  status: string;
  accountId: string | null;
  canQuickApprove: boolean;
  reviewHint: string | null;
  createdAt: Date;
  expiresAt: Date;
};

export function summarizeProposalRow(row: {
  id: string;
  kind: string;
  title: string;
  status: string;
  payload: unknown;
  createdAt: Date;
  expiresAt: Date;
}): ProposalSummary {
  if (row.kind === "trade_import") {
    const parsed = tradeImportPayload.safeParse(row.payload);
    if (!parsed.success) {
      return {
        id: row.id,
        kind: "trade_import",
        title: row.title,
        status: row.status,
        accountId: null,
        canQuickApprove: false,
        reviewHint: "نیاز به بازبینی",
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
      };
    }
    const included = parsed.data.trades.filter((trade) => !trade.excluded);
    const hasBlocking = included.some((trade) => trade.status !== "resolved");
    const hasDuplicates = included.some((trade) => trade.duplicateWarning !== null);
    const hasWarnings = parsed.data.warnings.length > 0 || hasDuplicates || included.some((trade) => trade.checkWarning !== null);
    const reviewHint = hasBlocking
      ? "نماد نیاز به تأیید دارد"
      : hasDuplicates
        ? "احتمال ثبت تکراری — پیش از تأیید بررسی کنید"
        : hasWarnings
          ? "دارای هشدار پیش از ثبت"
          : included.length === 0
            ? "ردیفی برای ثبت انتخاب نشده"
            : null;
    return {
      id: row.id,
      kind: "trade_import",
      title: row.title,
      status: row.status,
      accountId: parsed.data.accountId,
      canQuickApprove: included.length === 1 && !hasBlocking && !hasWarnings,
      reviewHint,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
  }

  if (row.kind === "cash_move") {
    const parsed = cashMovePayload.safeParse(row.payload);
    if (!parsed.success) {
      return {
        id: row.id,
        kind: "cash_move",
        title: row.title,
        status: row.status,
        accountId: null,
        canQuickApprove: false,
        reviewHint: "نیاز به بازبینی",
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
      };
    }
    const included = parsed.data.moves.filter((move) => !move.excluded);
    const hasWarnings = parsed.data.warnings.length > 0;
    const reviewHint = hasWarnings ? "دارای هشدار پیش از ثبت" : included.length === 0 ? "ردیفی برای ثبت انتخاب نشده" : null;
    return {
      id: row.id,
      kind: "cash_move",
      title: row.title,
      status: row.status,
      accountId: parsed.data.accountId,
      canQuickApprove: included.length === 1 && !hasWarnings,
      reviewHint,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
  }

  if (row.kind === "transfer") {
    const parsed = transferPayload.safeParse(row.payload);
    if (!parsed.success) {
      return {
        id: row.id,
        kind: "transfer",
        title: row.title,
        status: row.status,
        accountId: null,
        canQuickApprove: false,
        reviewHint: "نیاز به بازبینی",
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
      };
    }
    const needsSymbol =
      (parsed.data.transferKind === "broker_share" || parsed.data.transferKind === "source_share") && !parsed.data.insCode;
    const hasWarnings = parsed.data.warnings.length > 0;
    const reviewHint = needsSymbol ? "نماد نیاز به تأیید دارد" : hasWarnings ? "دارای هشدار پیش از ثبت" : null;
    return {
      id: row.id,
      kind: "transfer",
      title: row.title,
      status: row.status,
      accountId: parsed.data.accountId,
      canQuickApprove: !needsSymbol && !hasWarnings,
      reviewHint,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
  }

  const parsed = openingImportPayload.safeParse(row.payload);
  if (!parsed.success) {
    return {
      id: row.id,
      kind: "opening_import",
      title: row.title,
      status: row.status,
      accountId: null,
      canQuickApprove: false,
      reviewHint: "نیاز به بازبینی",
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
  }
  const included = parsed.data.positions.filter((position) => !position.excluded);
  const hasBlocking = included.some((position) => position.status !== "resolved");
  const hasWarnings = parsed.data.warnings.length > 0 || included.some((position) => position.checkWarning !== null);
  const reviewHint = hasBlocking ? "نماد نیاز به تأیید دارد" : hasWarnings ? "دارای هشدار پیش از ثبت" : null;
  return {
    id: row.id,
    kind: "opening_import",
    title: row.title,
    status: row.status,
    accountId: parsed.data.accountId,
    canQuickApprove: false,
    reviewHint,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

export async function listProposalSummaries(ctx: WorkspaceCtx): Promise<ProposalSummary[]> {
  const rows = await ctx.db
    .select({
      id: proposal.id,
      kind: proposal.kind,
      title: proposal.title,
      status: proposal.status,
      payload: proposal.payload,
      createdAt: proposal.createdAt,
      expiresAt: proposal.expiresAt,
    })
    .from(proposal)
    .where(eq(proposal.organizationId, ctx.organizationId))
    .orderBy(desc(proposal.createdAt))
    .limit(100);
  return rows.map(summarizeProposalRow);
}

export async function listProposals(ctx: WorkspaceCtx) {
  return ctx.db
    .select({
      id: proposal.id,
      title: proposal.title,
      status: proposal.status,
      createdAt: proposal.createdAt,
      expiresAt: proposal.expiresAt,
    })
    .from(proposal)
    .where(eq(proposal.organizationId, ctx.organizationId))
    .orderBy(desc(proposal.createdAt))
    .limit(100);
}

/** Edits a pending import before approval: cash, date, a different instrument for a row, or leaving a row out. */
export async function updateOpeningImport(
  ctx: WorkspaceCtx,
  id: string,
  patch: {
    date?: string;
    cashRial?: bigint | null;
    positions?: { index: number; insCode?: string; excluded?: boolean }[];
  },
) {
  const current = await getProposal(ctx, id);
  if (current.status !== "pending") throw new ProposalNotPendingError();
  if (current.kind !== "opening_import") throw new Error("این پیشنهاد از نوع تراز افتتاحیه نیست.");
  const payload = { ...current.payload, positions: current.payload.positions.map((position) => ({ ...position })) };
  if (patch.date) payload.date = patch.date;
  if (patch.cashRial !== undefined) payload.cashRial = patch.cashRial;
  for (const change of patch.positions ?? []) {
    const position = payload.positions[change.index];
    if (!position) continue;
    if (change.excluded !== undefined) position.excluded = change.excluded;
    if (change.insCode) {
      const candidate = position.candidates.find((item) => item.insCode === change.insCode);
      position.insCode = change.insCode;
      position.name = candidate?.name ?? position.name;
      position.status = "resolved";
    }
  }
  const [row] = await ctx.db
    .update(proposal)
    .set({ payload: serializePayload(payload) })
    .where(and(eq(proposal.id, id), eq(proposal.organizationId, ctx.organizationId), eq(proposal.status, "pending")))
    .returning({ id: proposal.id });
  if (!row) throw new ProposalNotPendingError();
}

/** Edits a pending trade import before approval: symbol, side, date, quantity, price, tags, note, or exclusion. */
export async function updateTradeImport(
  ctx: WorkspaceCtx,
  id: string,
  patch: {
    trades: {
      index: number;
      insCode?: string;
      side?: "buy" | "sell";
      date?: string;
      quantity?: bigint;
      priceRial?: bigint;
      strategyTags?: string[];
      allocations?: { capitalSourceId?: string | null; sourceName?: string; quantity: bigint }[];
      note?: string;
      excluded?: boolean;
    }[];
  },
) {
  const current = await getProposal(ctx, id);
  if (current.status !== "pending") throw new ProposalNotPendingError();
  if (current.kind !== "trade_import") throw new Error("این پیشنهاد از نوع ثبت معامله نیست.");
  const payload = { ...current.payload, trades: current.payload.trades.map((trade) => ({ ...trade })) };
  for (const change of patch.trades) {
    const trade = payload.trades[change.index];
    if (!trade) continue;
    if (change.excluded !== undefined) trade.excluded = change.excluded;
    if (change.side) trade.side = change.side;
    if (change.date) trade.date = change.date;
    if (change.quantity !== undefined && change.quantity > 0n) trade.quantity = change.quantity;
    if (change.priceRial !== undefined && change.priceRial > 0n) {
      trade.priceRial = change.priceRial;
      trade.checkWarning = null;
      if (trade.insCode) trade.status = "resolved";
    }
    if (change.strategyTags !== undefined) trade.strategyTags = change.strategyTags;
    if (change.allocations !== undefined) {
      trade.allocations = change.allocations.map((slice) => ({
        capitalSourceId: slice.capitalSourceId ?? null,
        sourceName: slice.sourceName ?? "",
        quantity: slice.quantity,
        amountRial: null,
      }));
    }
    if (change.note !== undefined) trade.note = change.note;
    if (change.insCode) {
      const candidate = trade.candidates.find((item) => item.insCode === change.insCode);
      trade.insCode = change.insCode;
      trade.name = candidate?.name ?? trade.name;
      trade.status = "resolved";
      trade.checkWarning = null;
    }
  }
  const duplicateCheck = await detectAccountTradeDuplicates(
    ctx,
    payload.accountId,
    payload.trades.map((trade, index) => ({
      index,
      insCode: trade.insCode,
      symbol: trade.symbol,
      side: trade.side,
      date: trade.date,
      quantity: trade.quantity,
      priceRial: trade.priceRial,
      executedTime: trade.executedTime,
      note: trade.note,
      excluded: trade.excluded,
    })),
    { excludeProposalId: id },
  );
  payload.trades = payload.trades.map((trade, index) => ({
    ...trade,
    duplicateWarning: duplicateCheck.matches.get(index)?.message ?? null,
  }));
  const nonDuplicateWarnings = payload.warnings.filter((warning) => !warning.startsWith("هشدار ثبت تکراری:"));
  payload.warnings = duplicateCheck.summaryWarning ? [duplicateCheck.summaryWarning, ...nonDuplicateWarnings] : nonDuplicateWarnings;

  const [row] = await ctx.db
    .update(proposal)
    .set({ payload: serializePayload(payload) })
    .where(and(eq(proposal.id, id), eq(proposal.organizationId, ctx.organizationId), eq(proposal.status, "pending")))
    .returning({ id: proposal.id });
  if (!row) throw new ProposalNotPendingError();
}

/** Edits a pending cash move proposal before approval: kind, date, amount, tags, note, or exclusion. */
export async function updateCashMove(
  ctx: WorkspaceCtx,
  id: string,
  patch: {
    moves: {
      index: number;
      kind?: "deposit" | "withdrawal" | "dividend";
      date?: string;
      amountRial?: bigint;
      strategyTags?: string[];
      allocations?: { capitalSourceId?: string | null; sourceName?: string; amountRial: bigint }[];
      note?: string;
      excluded?: boolean;
    }[];
  },
) {
  const current = await getProposal(ctx, id);
  if (current.status !== "pending") throw new ProposalNotPendingError();
  if (current.kind !== "cash_move") throw new Error("این پیشنهاد از نوع جابه‌جایی نقد نیست.");
  const payload = { ...current.payload, moves: current.payload.moves.map((move) => ({ ...move })) };
  for (const change of patch.moves) {
    const move = payload.moves[change.index];
    if (!move) continue;
    if (change.excluded !== undefined) move.excluded = change.excluded;
    if (change.kind) move.kind = change.kind;
    if (change.date) move.date = change.date;
    if (change.amountRial !== undefined && change.amountRial > 0n) move.amountRial = change.amountRial;
    if (change.strategyTags !== undefined) move.strategyTags = change.strategyTags;
    if (change.allocations !== undefined) {
      move.allocations = change.allocations.map((slice) => ({
        capitalSourceId: slice.capitalSourceId ?? null,
        sourceName: slice.sourceName ?? "",
        quantity: null,
        amountRial: slice.amountRial,
      }));
    }
    if (change.note !== undefined) move.note = change.note;
  }
  const [row] = await ctx.db
    .update(proposal)
    .set({ payload: serializePayload(payload) })
    .where(and(eq(proposal.id, id), eq(proposal.organizationId, ctx.organizationId), eq(proposal.status, "pending")))
    .returning({ id: proposal.id });
  if (!row) throw new ProposalNotPendingError();
}

async function resolveAllocationItems(txCtx: WorkspaceCtx, items: ProposalAllocationItem[]): Promise<EntryAllocationInput[]> {
  const resolved: EntryAllocationInput[] = [];
  for (const item of items) {
    let sourceId = item.capitalSourceId;
    if (!sourceId && item.sourceName.trim()) {
      sourceId = (await getOrCreateCapitalSource(txCtx, { name: item.sourceName.trim() })).id;
    }
    if (!sourceId) continue;
    resolved.push({
      capitalSourceId: sourceId,
      quantity: item.quantity ?? undefined,
      amountRial: item.amountRial ?? undefined,
    });
  }
  return resolved;
}

export type ApproveProposalOptions = {
  /** Optional one-click dust/shortfall settlements selected by the member when approving a trade_import proposal. */
  cashAdjustments?: { sourceId: string; kind: SourceCashSettlementKind }[];
};

/**
 * Applies an approved proposal. The status change and every ledger write happen in one
 * transaction, so a proposal is applied at most once and a failure leaves no partial data.
 */
export async function approveProposal(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  id: string,
  now = new Date(),
  options: ApproveProposalOptions = {},
) {
  const current = await getProposal(ctx, id);
  if (current.status !== "pending" || current.expiresAt <= now) throw new ProposalNotPendingError();

  if (current.kind === "transfer") {
    const { payload } = current;
    if ((payload.transferKind === "broker_share" || payload.transferKind === "source_share") && !payload.insCode) {
      throw new Error("نماد انتقال مشخص نیست.");
    }
    if (payload.insCode) await ensureInstrument(ctx.db, sources, payload.insCode, now);

    try {
      await ctx.db.transaction(async (tx) => {
        const [claimed] = await tx
          .update(proposal)
          .set({ status: "applied", decidedBy: ctx.userId, decidedAt: now })
          .where(
            and(
              eq(proposal.id, id),
              eq(proposal.organizationId, ctx.organizationId),
              eq(proposal.status, "pending"),
              gt(proposal.expiresAt, now),
            ),
          )
          .returning({ id: proposal.id });
        if (!claimed) throw new ProposalNotPendingError();

        const txCtx = { ...ctx, db: tx as unknown as Db };
        if (payload.transferKind === "broker_cash" || payload.transferKind === "broker_share") {
          if (!payload.toAccountId) throw new Error("حساب کارگزاری مقصد مشخص نیست.");
          const allocations = await resolveAllocationItems(txCtx, payload.allocations);
          await recordBrokerTransfer(txCtx, {
            fromAccountId: payload.fromAccountId,
            toAccountId: payload.toAccountId,
            date: payload.date,
            arrivalDate: payload.arrivalDate ?? undefined,
            insCode: payload.transferKind === "broker_share" ? payload.insCode! : undefined,
            quantity: payload.transferKind === "broker_share" ? payload.quantity! : undefined,
            amountRial: payload.transferKind === "broker_cash" ? payload.amountRial! : undefined,
            allocations,
            note: payload.note || current.title,
            source: "proposal",
          });
        } else {
          let fromSourceId = payload.fromSourceId;
          let toSourceId = payload.toSourceId;
          if (!fromSourceId && payload.fromSourceName.trim()) {
            fromSourceId = (await getOrCreateCapitalSource(txCtx, { name: payload.fromSourceName.trim() })).id;
          }
          if (!toSourceId && payload.toSourceName.trim()) {
            toSourceId = (await getOrCreateCapitalSource(txCtx, { name: payload.toSourceName.trim() })).id;
          }
          await recordSourceReallocation(txCtx, {
            accountId: payload.fromAccountId,
            date: payload.date,
            fromSourceId,
            toSourceId,
            insCode: payload.transferKind === "source_share" ? payload.insCode! : null,
            quantity: payload.transferKind === "source_share" ? payload.quantity! : null,
            amountRial: payload.transferKind === "source_cash" ? payload.amountRial! : null,
            note: payload.note || current.title,
          });
        }
      });
    } catch (error) {
      if (!(error instanceof ProposalNotPendingError)) {
        await ctx.db
          .update(proposal)
          .set({ status: "failed", decidedBy: ctx.userId, decidedAt: now, error: (error as Error).message })
          .where(and(eq(proposal.id, id), eq(proposal.status, "pending")));
      }
      throw error;
    }
    return;
  }

  if (current.kind === "cash_move") {
    const { payload } = current;
    const included = payload.moves.filter((move) => !move.excluded);
    if (included.length === 0) throw new Error("هیچ جابه‌جایی نقدی برای ثبت انتخاب نشده است.");

    try {
      await ctx.db.transaction(async (tx) => {
        const [claimed] = await tx
          .update(proposal)
          .set({ status: "applied", decidedBy: ctx.userId, decidedAt: now })
          .where(
            and(
              eq(proposal.id, id),
              eq(proposal.organizationId, ctx.organizationId),
              eq(proposal.status, "pending"),
              gt(proposal.expiresAt, now),
            ),
          )
          .returning({ id: proposal.id });
        if (!claimed) throw new ProposalNotPendingError();

        const txCtx = { ...ctx, db: tx as unknown as Db };
        const source = payload.source === "agent" ? "proposal" : "manual";
        for (const move of included) {
          const allocations = await resolveAllocationItems(txCtx, move.allocations);
          await recordCashMove(txCtx, {
            accountId: payload.accountId,
            kind: move.kind,
            date: move.date,
            amountRial: move.amountRial,
            insCode: move.insCode ?? undefined,
            strategyTags: move.strategyTags,
            allocations,
            note: move.note || undefined,
            source,
          });
        }
      });
    } catch (error) {
      if (!(error instanceof ProposalNotPendingError)) {
        await ctx.db
          .update(proposal)
          .set({ status: "failed", decidedBy: ctx.userId, decidedAt: now, error: (error as Error).message })
          .where(and(eq(proposal.id, id), eq(proposal.status, "pending")));
      }
      throw error;
    }
    return;
  }

  if (current.kind === "trade_import") {
    const { payload } = current;
    const included = payload.trades.filter((trade) => !trade.excluded);
    if (included.length === 0) throw new Error("هیچ معامله‌ای برای ثبت انتخاب نشده است.");
    const unresolved = included.filter((trade) => !trade.insCode);
    if (unresolved.length > 0) {
      throw new Error(`نماد این معامله‌ها مشخص نیست؛ انتخابشان کنید یا کنار بگذارید: ${unresolved.map((t) => t.symbol).join("، ")}`);
    }
    for (const trade of included) await ensureInstrument(ctx.db, sources, trade.insCode!, now);

    try {
      await ctx.db.transaction(async (tx) => {
        const [claimed] = await tx
          .update(proposal)
          .set({ status: "applied", decidedBy: ctx.userId, decidedAt: now })
          .where(
            and(
              eq(proposal.id, id),
              eq(proposal.organizationId, ctx.organizationId),
              eq(proposal.status, "pending"),
              gt(proposal.expiresAt, now),
            ),
          )
          .returning({ id: proposal.id });
        if (!claimed) throw new ProposalNotPendingError();

        const txCtx = { ...ctx, db: tx as unknown as Db };
        const source = payload.source === "screenshot" ? "screenshot" : "proposal";
        const latestBuyDateBySource = new Map<string, string>();
        let latestTradeDate = "";
        for (const trade of included) {
          if (trade.date > latestTradeDate) latestTradeDate = trade.date;
          const allocations = await resolveAllocationItems(txCtx, trade.allocations);
          if (trade.side === "buy") {
            for (const slice of allocations) {
              const prev = latestBuyDateBySource.get(slice.capitalSourceId) ?? "";
              if (trade.date > prev) latestBuyDateBySource.set(slice.capitalSourceId, trade.date);
            }
          }
          await recordTrade(txCtx, {
            accountId: payload.accountId,
            side: trade.side,
            insCode: trade.insCode!,
            date: trade.date,
            quantity: trade.quantity,
            priceRial: trade.priceRial,
            feeRial: trade.feeRial ?? undefined,
            taxRial: trade.taxRial ?? undefined,
            strategyTags: trade.strategyTags,
            allocations,
            note: appendTimeToNote(trade.note || current.title, trade.executedTime),
            source,
          });
        }
        const seenAdjustmentSources = new Set<string>();
        for (const adj of options.cashAdjustments ?? []) {
          if (seenAdjustmentSources.has(adj.sourceId)) continue;
          seenAdjustmentSources.add(adj.sourceId);
          const settleDate = latestBuyDateBySource.get(adj.sourceId) ?? latestTradeDate;
          if (!settleDate) continue;
          await settleSourceCashWithUnallocated(txCtx, {
            accountId: payload.accountId,
            sourceId: adj.sourceId,
            kind: adj.kind,
            date: settleDate,
          });
        }
      });
    } catch (error) {
      if (!(error instanceof ProposalNotPendingError)) {
        await ctx.db
          .update(proposal)
          .set({ status: "failed", decidedBy: ctx.userId, decidedAt: now, error: (error as Error).message })
          .where(and(eq(proposal.id, id), eq(proposal.status, "pending")));
      }
      throw error;
    }
    return;
  }

  const { payload } = current;

  const included = payload.positions.filter((position) => !position.excluded);
  const unresolved = included.filter((position) => !position.insCode);
  if (unresolved.length > 0) {
    throw new Error(`نماد این ردیف‌ها مشخص نیست؛ انتخابشان کنید یا کنار بگذارید: ${unresolved.map((p) => p.symbol).join("، ")}`);
  }
  for (const position of included) await ensureInstrument(ctx.db, sources, position.insCode!, now);
  for (const item of payload.entitlements) if (item.insCode) await ensureInstrument(ctx.db, sources, item.insCode, now);

  try {
    await ctx.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(proposal)
        .set({ status: "applied", decidedBy: ctx.userId, decidedAt: now })
        .where(
          and(
            eq(proposal.id, id),
            eq(proposal.organizationId, ctx.organizationId),
            eq(proposal.status, "pending"),
            gt(proposal.expiresAt, now),
          ),
        )
        .returning({ id: proposal.id });
      if (!claimed) throw new ProposalNotPendingError();

      const txCtx = { ...ctx, db: tx as unknown as Db };
      await recordOpeningBalance(txCtx, {
        accountId: payload.accountId,
        date: payload.date,
        cashRial: payload.incremental ? payload.cashRial : (payload.cashRial ?? 0n),
        positions: included.map((position) => ({
          insCode: position.insCode!,
          quantity: position.quantity,
          avgPriceRial: position.avgPriceRial,
          costRial: position.costRial,
        })),
        note: current.title,
        allowIncremental: payload.incremental,
      });
      const entitled = payload.entitlements.filter((item) => item.insCode);
      if (entitled.length > 0) {
        await tx.insert(entitlement).values(
          entitled.map((item) => ({
            organizationId: ctx.organizationId,
            accountId: payload.accountId,
            kind: item.kind,
            insCode: item.insCode!,
            quantity: item.quantity,
            proposalId: id,
          })),
        );
      }
    });
  } catch (error) {
    if (!(error instanceof ProposalNotPendingError)) {
      await ctx.db
        .update(proposal)
        .set({ status: "failed", decidedBy: ctx.userId, decidedAt: now, error: (error as Error).message })
        .where(and(eq(proposal.id, id), eq(proposal.status, "pending")));
    }
    throw error;
  }
}

export async function rejectProposal(ctx: WorkspaceCtx, id: string, now = new Date()) {
  const [row] = await ctx.db
    .update(proposal)
    .set({ status: "rejected", decidedBy: ctx.userId, decidedAt: now })
    .where(and(eq(proposal.id, id), eq(proposal.organizationId, ctx.organizationId), eq(proposal.status, "pending")))
    .returning({ id: proposal.id });
  if (!row) throw new ProposalNotPendingError();
}

/** Marks every pending proposal past its expiry as expired. Returns how many. */
export async function expireProposals(db: Db, now = new Date()) {
  const rows = await db
    .update(proposal)
    .set({ status: "expired", decidedAt: now })
    .where(and(eq(proposal.status, "pending"), lte(proposal.expiresAt, now)))
    .returning({ id: proposal.id });
  return rows.length;
}

export const pendingCount = (ctx: WorkspaceCtx) =>
  ctx.db
    .select({ count: sql<number>`count(*)::int` })
    .from(proposal)
    .where(and(eq(proposal.organizationId, ctx.organizationId), eq(proposal.status, "pending")))
    .then(([row]) => row.count);
