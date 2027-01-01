import { and, asc, eq, inArray } from "drizzle-orm";

import {
  broker,
  brokerageAccount,
  feeRate,
  holder,
  instrument,
  ledgerEntry,
  portfolio,
  portfolioAccount,
} from "@/db/schema";
import type { Db } from "@/db/types";
import { attachEntryAllocationsInTx, type EntryAllocationInput } from "@/lib/capital/allocations";
import { computeFees, type FeeRateRow } from "@/lib/fees/calculate";
import { replay, type LedgerProblem } from "@/lib/ledger/engine";
import { rowToEvent, type LedgerEntryRow } from "@/lib/ledger/row";
import { tradeValueRial } from "@/lib/quantity";

export { rowToEvent };

export type WorkspaceCtx = { db: Db; organizationId: string; userId: string | null };

export class LedgerRejectedError extends Error {
  constructor(readonly problems: LedgerProblem[]) {
    super(`Ledger rejected the entry: ${problems.map((problem) => problem.code).join(", ")}`);
    this.name = "LedgerRejectedError";
  }
}

// ---------- Holders, brokers, accounts, portfolios ----------

export async function createHolder(ctx: WorkspaceCtx, name: string) {
  const [row] = await ctx.db.insert(holder).values({ organizationId: ctx.organizationId, name: name.trim() }).returning();
  return row;
}

export async function createBroker(ctx: WorkspaceCtx, name: string) {
  const [row] = await ctx.db
    .insert(broker)
    .values({ organizationId: ctx.organizationId, name: name.trim() })
    .onConflictDoUpdate({ target: [broker.organizationId, broker.name], set: { name: name.trim() } })
    .returning();
  return row;
}

export async function createAccount(ctx: WorkspaceCtx, input: { holderId: string; brokerId: string; label?: string }) {
  const [h] = await ctx.db.select().from(holder).where(and(eq(holder.id, input.holderId), eq(holder.organizationId, ctx.organizationId)));
  const [b] = await ctx.db.select().from(broker).where(and(eq(broker.id, input.brokerId), eq(broker.organizationId, ctx.organizationId)));
  if (!h || !b) throw new Error("Holder or broker not found in this workspace");
  const [row] = await ctx.db
    .insert(brokerageAccount)
    .values({ organizationId: ctx.organizationId, holderId: h.id, brokerId: b.id, label: input.label?.trim() || null })
    .returning();
  return row;
}

export async function listHolders(ctx: WorkspaceCtx) {
  return ctx.db.select().from(holder).where(eq(holder.organizationId, ctx.organizationId)).orderBy(asc(holder.createdAt));
}

export async function listBrokers(ctx: WorkspaceCtx) {
  return ctx.db.select().from(broker).where(eq(broker.organizationId, ctx.organizationId)).orderBy(asc(broker.name));
}

export async function listAccounts(ctx: WorkspaceCtx) {
  return ctx.db
    .select({
      id: brokerageAccount.id,
      label: brokerageAccount.label,
      holderId: holder.id,
      holderName: holder.name,
      brokerId: broker.id,
      brokerName: broker.name,
    })
    .from(brokerageAccount)
    .innerJoin(holder, eq(holder.id, brokerageAccount.holderId))
    .innerJoin(broker, eq(broker.id, brokerageAccount.brokerId))
    .where(eq(brokerageAccount.organizationId, ctx.organizationId))
    .orderBy(asc(holder.name), asc(broker.name));
}

async function assertAccountsInWorkspace(ctx: WorkspaceCtx, accountIds: string[]) {
  if (accountIds.length === 0) return;
  const rows = await ctx.db
    .select({ id: brokerageAccount.id })
    .from(brokerageAccount)
    .where(and(inArray(brokerageAccount.id, accountIds), eq(brokerageAccount.organizationId, ctx.organizationId)));
  if (rows.length !== new Set(accountIds).size) throw new Error("Account not found in this workspace");
}

export async function createPortfolio(ctx: WorkspaceCtx, input: { name: string; accountIds: string[] }) {
  return ctx.db.transaction(async (tx) => {
    const txCtx: WorkspaceCtx = { ...ctx, db: tx as unknown as Db };
    await assertAccountsInWorkspace(txCtx, input.accountIds);
    const [row] = await tx.insert(portfolio).values({ organizationId: ctx.organizationId, name: input.name.trim() }).returning();
    if (input.accountIds.length > 0) {
      await tx.insert(portfolioAccount).values(input.accountIds.map((accountId) => ({ portfolioId: row.id, accountId })));
    }
    return row;
  });
}

export async function setPortfolioAccounts(ctx: WorkspaceCtx, portfolioId: string, accountIds: string[]) {
  await ctx.db.transaction(async (tx) => {
    const txCtx: WorkspaceCtx = { ...ctx, db: tx as unknown as Db };
    const [row] = await tx
      .select({ id: portfolio.id })
      .from(portfolio)
      .where(and(eq(portfolio.id, portfolioId), eq(portfolio.organizationId, ctx.organizationId)))
      .for("update");
    if (!row) throw new Error("Portfolio not found in this workspace");
    await assertAccountsInWorkspace(txCtx, accountIds);
    await tx.delete(portfolioAccount).where(eq(portfolioAccount.portfolioId, portfolioId));
    if (accountIds.length > 0) await tx.insert(portfolioAccount).values(accountIds.map((accountId) => ({ portfolioId, accountId })));
  });
}

export async function listPortfolios(ctx: WorkspaceCtx) {
  const rows = await ctx.db
    .select({ id: portfolio.id, name: portfolio.name, accountId: portfolioAccount.accountId })
    .from(portfolio)
    .leftJoin(portfolioAccount, eq(portfolioAccount.portfolioId, portfolio.id))
    .where(eq(portfolio.organizationId, ctx.organizationId))
    .orderBy(asc(portfolio.createdAt));
  const byId = new Map<string, { id: string; name: string; accountIds: string[] }>();
  for (const row of rows) {
    const entry = byId.get(row.id) ?? { id: row.id, name: row.name, accountIds: [] };
    if (row.accountId) entry.accountIds.push(row.accountId);
    byId.set(row.id, entry);
  }
  return [...byId.values()];
}

// ---------- Ledger ----------

type EntryRow = LedgerEntryRow;

/** Ledger entries of the given accounts (only those in this workspace), in replay order. */
export async function loadEntries(ctx: WorkspaceCtx, accountIds: string[]) {
  if (accountIds.length === 0) return [];
  return ctx.db
    .select()
    .from(ledgerEntry)
    .where(and(inArray(ledgerEntry.accountId, accountIds), eq(ledgerEntry.organizationId, ctx.organizationId)))
    .orderBy(asc(ledgerEntry.occurredOn), asc(ledgerEntry.seq));
}

export async function loadEvents(ctx: WorkspaceCtx, accountIds: string[]) {
  return (await loadEntries(ctx, accountIds)).map((row) => ({ accountId: row.accountId, date: row.occurredOn, event: rowToEvent(row) }));
}

type EntryDraft = Omit<typeof ledgerEntry.$inferInsert, "id" | "organizationId" | "accountId" | "seq" | "recordedAt">;

/**
 * Appends entries to one account after checking that the whole ledger still replays cleanly.
 * The account row is locked so two writers cannot both pass the check.
 */
export async function recordEntries(ctx: WorkspaceCtx, accountId: string, drafts: EntryDraft[]) {
  return ctx.db.transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(brokerageAccount)
      .where(and(eq(brokerageAccount.id, accountId), eq(brokerageAccount.organizationId, ctx.organizationId)))
      .for("update");
    if (!account) throw new Error("Account not found in this workspace");

    const existing = await tx
      .select()
      .from(ledgerEntry)
      .where(eq(ledgerEntry.accountId, accountId))
      .orderBy(asc(ledgerEntry.occurredOn), asc(ledgerEntry.seq));

    const newRows: EntryRow[] = drafts.map((draft, i) => ({
      id: crypto.randomUUID(),
      organizationId: ctx.organizationId,
      accountId,
      seq: Number.MAX_SAFE_INTEGER - drafts.length + i,
      feeRial: 0n,
      taxRial: 0n,
      strategyTags: [],
      source: "manual",
      createdBy: ctx.userId,
      recordedAt: new Date(),
      insCode: null,
      quantity: null,
      priceRial: null,
      amountRial: null,
      reversesEntryId: null,
      note: null,
      ...draft,
    })) as EntryRow[];

    const ordered = [...existing, ...newRows].toSorted((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.seq - b.seq);
    const problems = replay(ordered.map(rowToEvent)).problems;
    const newIds = new Set(newRows.map((row) => row.id));
    const caused = problems.filter((problem) => newIds.has(problem.entryId));
    // A back-dated entry can also break a later existing entry (e.g. a sale that now oversells).
    const broken = problems.filter((problem) => !newIds.has(problem.entryId));
    const before = new Set(replay(existing.map(rowToEvent)).problems.map((problem) => problem.entryId));
    const newlyBroken = broken.filter((problem) => !before.has(problem.entryId));
    if (caused.length > 0 || newlyBroken.length > 0) throw new LedgerRejectedError([...caused, ...newlyBroken]);

    const inserted = await tx
      .insert(ledgerEntry)
      .values(newRows.map(({ seq: _seq, ...row }) => row))
      .returning();
    return inserted;
  });
}

export async function recordOpeningBalance(
  ctx: WorkspaceCtx,
  input: {
    accountId: string;
    date: string;
    /** Optional/null when adding incremental opening positions without touching cash. */
    cashRial?: bigint | null;
    /** `costRial` keeps the exact total when the average has decimals. */
    positions: { insCode: string; quantity: bigint; avgPriceRial: bigint; costRial?: bigint }[];
    note?: string;
    /** When true, allows adding pre-existing holdings/cash even if the account already has opening entries. */
    allowIncremental?: boolean;
  },
) {
  return ctx.db.transaction(async (tx) => {
    const txCtx: WorkspaceCtx = { ...ctx, db: tx as unknown as Db };
    const [acc] = await tx
      .select({ id: brokerageAccount.id })
      .from(brokerageAccount)
      .where(and(eq(brokerageAccount.id, input.accountId), eq(brokerageAccount.organizationId, ctx.organizationId)))
      .for("update");
    if (!acc) throw new Error("Account not found in this workspace");

    const events = await loadEvents(txCtx, [input.accountId]);
    const reversed = new Set(events.flatMap((entry) => (entry.event.kind === "reversal" ? [entry.event.reversesEntryId] : [])));
    const activeEvents = events.filter((entry) => entry.event.kind !== "reversal" && !reversed.has(entry.event.id));
    const hasOpening = activeEvents.some(
      (entry) => entry.event.kind === "opening_cash" || entry.event.kind === "opening_position",
    );
    if (hasOpening && !input.allowIncremental) {
      throw new Error("This account already has an opening balance; reverse it first to record a new one");
    }

    const drafts: EntryDraft[] = [];
    const shouldRecordCash =
      input.allowIncremental
        ? input.cashRial !== undefined && input.cashRial !== null && input.cashRial > 0n
        : input.cashRial !== undefined && input.cashRial !== null;

    if (shouldRecordCash) {
      drafts.push({
        kind: "opening_cash",
        occurredOn: input.date,
        amountRial: input.cashRial!,
        note: input.note ?? null,
      });
    }

    const existingOpeningInsCodes = new Set(
      activeEvents.flatMap((entry) => (entry.event.kind === "opening_position" ? [entry.event.insCode] : [])),
    );
    for (const position of input.positions) {
      if (input.allowIncremental && existingOpeningInsCodes.has(position.insCode)) {
        throw new Error(`موجودی اول‌دوره برای نماد ${position.insCode} قبلاً ثبت شده است؛ برای اصلاح آن ابتدا ردیف قبلی را برگردانید.`);
      }
      drafts.push({
        kind: "opening_position" as const,
        occurredOn: input.date,
        insCode: position.insCode,
        quantity: position.quantity,
        priceRial: position.avgPriceRial,
        amountRial: position.costRial ?? null,
        note: input.note ?? null,
      });
    }

    if (drafts.length === 0) return [];
    return recordEntries(txCtx, input.accountId, drafts);
  });
}

async function feeRows(db: Db): Promise<FeeRateRow[]> {
  const rows = await db.select().from(feeRate);
  return rows.map((row) => ({ ...row, rate: String(row.rate) }));
}

export async function recordTrade(
  ctx: WorkspaceCtx,
  input: {
    accountId: string;
    side: "buy" | "sell";
    insCode: string;
    date: string;
    quantity: bigint;
    priceRial: bigint;
    /** Leave out to compute from the fee schedule. */
    feeRial?: bigint;
    taxRial?: bigint;
    strategyTags?: string[];
    allocations?: EntryAllocationInput[];
    note?: string;
    source?: "manual" | "screenshot" | "proposal";
  },
) {
  let feeRial = input.feeRial;
  let taxRial = input.taxRial ?? (input.side === "buy" ? 0n : undefined);

  if (feeRial === undefined || taxRial === undefined) {
    const [inst] = await ctx.db.select().from(instrument).where(eq(instrument.insCode, input.insCode));
    if (!inst) throw new Error(`Unknown instrument ${input.insCode}`);
    const fees = computeFees(
      { market: inst.market, kind: inst.kind, side: input.side, valueRial: tradeValueRial(input.quantity, input.priceRial, input.insCode), on: input.date },
      await feeRows(ctx.db),
    );
    feeRial ??= fees.feeRial;
    taxRial ??= fees.taxRial;
  }

  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const txCtx = { ...ctx, db: txDb };
    const [entry] = await recordEntries(txCtx, input.accountId, [
      {
        kind: input.side,
        occurredOn: input.date,
        insCode: input.insCode,
        quantity: input.quantity,
        priceRial: input.priceRial,
        feeRial,
        taxRial,
        strategyTags: input.strategyTags ?? [],
        note: input.note ?? null,
        source: input.source ?? "manual",
      },
    ]);
    await attachEntryAllocationsInTx(txDb, ctx.organizationId, input.accountId, entry, input.allocations ?? []);
    return entry;
  });
}

export async function recordCashMove(
  ctx: WorkspaceCtx,
  input: {
    accountId: string;
    kind: "deposit" | "withdrawal" | "dividend";
    date: string;
    amountRial: bigint;
    insCode?: string;
    strategyTags?: string[];
    allocations?: EntryAllocationInput[];
    autoSplitByHoldings?: boolean;
    note?: string;
    source?: "manual" | "screenshot" | "proposal";
  },
) {
  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const txCtx = { ...ctx, db: txDb };
    const [entry] = await recordEntries(txCtx, input.accountId, [
      {
        kind: input.kind,
        occurredOn: input.date,
        amountRial: input.amountRial,
        insCode: input.insCode ?? null,
        strategyTags: input.strategyTags ?? [],
        note: input.note ?? null,
        source: input.source ?? "manual",
      },
    ]);
    await attachEntryAllocationsInTx(txDb, ctx.organizationId, input.accountId, entry, input.allocations ?? [], {
      autoSplitByHoldings: input.autoSplitByHoldings ?? (input.kind === "dividend" && Boolean(input.insCode)),
    });
    return entry;
  });
}

export async function reverseEntry(ctx: WorkspaceCtx, entryId: string, note?: string) {
  const [target] = await ctx.db
    .select()
    .from(ledgerEntry)
    .where(and(eq(ledgerEntry.id, entryId), eq(ledgerEntry.organizationId, ctx.organizationId)));
  if (!target) throw new Error("Entry not found in this workspace");

  if (target.transferGroupId) {
    const linked = await ctx.db
      .select()
      .from(ledgerEntry)
      .where(and(eq(ledgerEntry.organizationId, ctx.organizationId), eq(ledgerEntry.transferGroupId, target.transferGroupId)));
    const accountIds = [...new Set(linked.map((row) => row.accountId))].toSorted();
    return ctx.db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const txCtx = { ...ctx, db: txDb };
      for (const accId of accountIds) {
        await tx
          .select({ id: brokerageAccount.id })
          .from(brokerageAccount)
          .where(and(eq(brokerageAccount.id, accId), eq(brokerageAccount.organizationId, ctx.organizationId)))
          .for("update");
      }
      // Reverse transfer_in before transfer_out so destination oversell checks fail cleanly if shares were already sold.
      const ordered = linked.toSorted((a, b) => (a.kind === "transfer_in" ? -1 : b.kind === "transfer_in" ? 1 : 0));
      let primary: typeof ledgerEntry.$inferSelect | undefined;
      for (const row of ordered) {
        const [rev] = await recordEntries(txCtx, row.accountId, [
          { kind: "reversal", occurredOn: row.occurredOn, reversesEntryId: row.id, note: note ?? null },
        ]);
        if (row.id === target.id) primary = rev;
      }
      return primary!;
    });
  }

  const [entry] = await recordEntries(ctx, target.accountId, [
    { kind: "reversal", occurredOn: target.occurredOn, reversesEntryId: target.id, note: note ?? null },
  ]);
  return entry;
}

export async function feeSchedule(db: Db) {
  return feeRows(db);
}
