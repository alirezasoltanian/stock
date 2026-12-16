import { and, desc, eq, gt, lte, sql } from "drizzle-orm";

import { entitlement, proposal } from "@/db/schema";
import type { Db } from "@/db/types";
import { formatNumberFa, formatToman } from "@/lib/format";
import {
  cashMovePayload,
  openingImportPayload,
  serializePayload,
  tradeImportPayload,
  type CashMovePayload,
  type OpeningImportPayload,
  type TradeImportPayload,
} from "@/lib/import/payload";
import { resolveSymbol } from "@/lib/import/resolve";
import { ensureInstrument } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { recordCashMove, recordOpeningBalance, recordTrade, type WorkspaceCtx } from "@/lib/portfolio/service";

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
};

/**
 * The broker shows a value net of sale costs (at most about 1%). If quantity x close is far from it,
 * the symbol or quantity was probably misread, so the member has to confirm the row.
 */
async function valueCheck(sources: MarketSources, insCode: string, quantity: bigint, valueRial: bigint) {
  let closeRial: bigint;
  try {
    closeRial = (await sources.tsetmc.quote(insCode)).closeRial;
  } catch {
    return null;
  }
  const gross = quantity * closeRial;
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
    warnings?: string[];
    fileKey?: string | null;
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const positions: OpeningImportPayload["positions"] = [];
  const entitlements: OpeningImportPayload["entitlements"] = [];

  for (const row of input.rows) {
    const match = await resolveSymbol(sources, row.symbol, row.description);
    const insCode = match.status === "unresolved" ? null : match.insCode;
    if (row.quantity > 0n) {
      const checkWarning = insCode && row.valueRial ? await valueCheck(sources, insCode, row.quantity, row.valueRial) : null;
      // A single look-alike suggestion is confirmed when the broker's own value matches that instrument.
      const confirmedByValue =
        match.status === "ambiguous" && match.candidates.length === 1 && Boolean(row.valueRial) && checkWarning === null;
      const status = confirmedByValue ? "resolved" : checkWarning && match.status === "resolved" ? "ambiguous" : match.status;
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
        excluded: false,
      });
    }
    if (row.pendingBonus && row.pendingBonus > 0n) entitlements.push({ symbol: row.symbol, insCode, kind: "bonus_shares", quantity: row.pendingBonus });
    if (row.pendingRights && row.pendingRights > 0n) entitlements.push({ symbol: row.symbol, insCode, kind: "rights", quantity: row.pendingRights });
  }

  const payload: OpeningImportPayload = {
    accountId: input.accountId,
    source: input.source,
    date: input.date,
    cashRial: input.cashRial,
    positions,
    entitlements,
    expectedTotalValueRial: input.expectedTotalValueRial ?? null,
    warnings: input.warnings ?? [],
  };
  const sourceLabel = input.source === "mofid_excel" ? "خروجی اکسل مفید" : "اسکرین‌شات";
  const [row] = await ctx.db
    .insert(proposal)
    .values({
      organizationId: ctx.organizationId,
      kind: "opening_import",
      title: `تراز افتتاحیه: ${formatNumberFa(positions.length)} نماد از ${sourceLabel}`,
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
  quantity: bigint;
  priceRial: bigint;
  feeRial?: bigint | null;
  taxRial?: bigint | null;
  strategyTags?: string[];
  note?: string;
};

/** Flags execution prices that look wildly off from the latest close (e.g. toman typed instead of rial). */
async function priceCheck(sources: MarketSources, insCode: string, priceRial: bigint) {
  let closeRial: bigint;
  try {
    closeRial = (await sources.tsetmc.quote(insCode)).closeRial;
  } catch {
    return null;
  }
  if (closeRial <= 0n) return null;
  const ratio = Number(priceRial) / Number(closeRial);
  if (ratio >= 0.7 && ratio <= 1.35) return null;
  return `قیمت معامله (${formatNumberFa(priceRial)} ریال) با آخرین قیمت پایانی (${formatNumberFa(closeRial)} ریال) اختلاف زیادی دارد؛ ریال/تومان یا عدد را چک کنید.`;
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
      quantity: row.quantity,
      priceRial: row.priceRial,
      feeRial: row.feeRial ?? null,
      taxRial: row.taxRial ?? null,
      strategyTags: row.strategyTags ?? [],
      note: row.note ?? "",
      checkWarning,
      excluded: false,
    });
  }

  const payload: TradeImportPayload = {
    accountId: input.accountId,
    source: input.source,
    trades,
    warnings: input.warnings ?? [],
  };
  const title =
    trades.length === 1
      ? `${trades[0].side === "buy" ? "خرید" : "فروش"} ${formatNumberFa(trades[0].quantity)} ${trades[0].symbol}`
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
  strategyTags?: string[];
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
  const payload: CashMovePayload = {
    accountId: input.accountId,
    source: input.source,
    moves: input.moves.map((move) => ({
      kind: move.kind,
      date: move.date,
      amountRial: move.amountRial,
      strategyTags: move.strategyTags ?? [],
      note: move.note ?? "",
      excluded: false,
    })),
    warnings: input.warnings ?? [],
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
  return { ...row, kind: "opening_import" as const, payload: openingImportPayload.parse(row.payload) };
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
    if (change.note !== undefined) trade.note = change.note;
    if (change.insCode) {
      const candidate = trade.candidates.find((item) => item.insCode === change.insCode);
      trade.insCode = change.insCode;
      trade.name = candidate?.name ?? trade.name;
      trade.status = "resolved";
      trade.checkWarning = null;
    }
  }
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
    if (change.note !== undefined) move.note = change.note;
  }
  const [row] = await ctx.db
    .update(proposal)
    .set({ payload: serializePayload(payload) })
    .where(and(eq(proposal.id, id), eq(proposal.organizationId, ctx.organizationId), eq(proposal.status, "pending")))
    .returning({ id: proposal.id });
  if (!row) throw new ProposalNotPendingError();
}

/**
 * Applies an approved proposal. The status change and every ledger write happen in one
 * transaction, so a proposal is applied at most once and a failure leaves no partial data.
 */
export async function approveProposal(ctx: WorkspaceCtx, sources: MarketSources, id: string, now = new Date()) {
  const current = await getProposal(ctx, id);
  if (current.status !== "pending" || current.expiresAt <= now) throw new ProposalNotPendingError();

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
          await recordCashMove(txCtx, {
            accountId: payload.accountId,
            kind: move.kind,
            date: move.date,
            amountRial: move.amountRial,
            strategyTags: move.strategyTags,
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
        for (const trade of included) {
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
            note: trade.note || current.title,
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
        cashRial: payload.cashRial ?? 0n,
        positions: included.map((position) => ({
          insCode: position.insCode!,
          quantity: position.quantity,
          avgPriceRial: position.avgPriceRial,
          costRial: position.costRial,
        })),
        note: current.title,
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
