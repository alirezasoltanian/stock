import { and, asc, eq, inArray } from "drizzle-orm";

import {
  brokerageAccount,
  capitalSource,
  instrument,
  ledgerEntry,
  ledgerEntryAllocation,
  sourceReallocation,
} from "@/db/schema";
import type { Db } from "@/db/types";
import { formatToman } from "@/lib/format";
import { averagePriceRial, replay } from "@/lib/ledger/engine";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { LedgerRejectedError, type WorkspaceCtx } from "@/lib/portfolio/service";

import {
  assertSourcesInWorkspace,
  attachEntryAllocationsInTx,
  CapitalAllocationError,
  loadCapitalEntriesForAccounts,
  type EntryAllocationInput,
} from "./allocations";
import {
  CAPITAL_CASH_DUST_THRESHOLD_RIAL,
  computeProportionalAllocation,
  replayCapital,
  UNALLOCATED_SOURCE,
  type CapitalAllocationSlice,
  type CapitalLedgerEntry,
  type CapitalReallocationEvent,
} from "./engine";

export { attachEntryAllocationsInTx, CapitalAllocationError, loadCapitalEntriesForAccounts, type EntryAllocationInput };
export type CapitalSourceKind = "personal" | "family" | "goal" | "other";

export function normalizeSourceName(name: string) {
  return normalizeFa(name).trim().replace(/\s+/g, " ").toLowerCase();
}

export async function listCapitalSources(ctx: WorkspaceCtx, options: { includeArchived?: boolean } = {}) {
  return ctx.db
    .select()
    .from(capitalSource)
    .where(
      and(
        eq(capitalSource.organizationId, ctx.organizationId),
        options.includeArchived ? undefined : eq(capitalSource.archived, false),
      ),
    )
    .orderBy(asc(capitalSource.createdAt));
}

export async function findCapitalSourceByName(ctx: WorkspaceCtx, name: string) {
  const normalized = normalizeSourceName(name);
  if (!normalized) return null;
  const [row] = await ctx.db
    .select()
    .from(capitalSource)
    .where(and(eq(capitalSource.organizationId, ctx.organizationId), eq(capitalSource.normalizedName, normalized)));
  return row ?? null;
}

export async function createCapitalSource(
  ctx: WorkspaceCtx,
  input: { name: string; kind?: CapitalSourceKind; note?: string | null },
) {
  const trimmed = input.name.trim();
  const normalizedName = normalizeSourceName(trimmed);
  if (!normalizedName) throw new Error("نام منبع سرمایه نباید خالی باشد.");
  const existing = await findCapitalSourceByName(ctx, trimmed);
  if (existing) {
    if (existing.archived) {
      const [restored] = await ctx.db
        .update(capitalSource)
        .set({ archived: false, name: trimmed, kind: input.kind ?? existing.kind, note: input.note ?? existing.note })
        .where(eq(capitalSource.id, existing.id))
        .returning();
      return restored;
    }
    throw new Error(`منبع سرمایه «${existing.name}» از قبل وجود دارد.`);
  }
  const [row] = await ctx.db
    .insert(capitalSource)
    .values({
      organizationId: ctx.organizationId,
      name: trimmed,
      normalizedName,
      kind: input.kind ?? "personal",
      note: input.note?.trim() || null,
    })
    .returning();
  return row;
}

export async function getOrCreateCapitalSource(
  ctx: WorkspaceCtx,
  input: { name: string; kind?: CapitalSourceKind; note?: string | null },
) {
  const trimmed = input.name.trim();
  const normalizedName = normalizeSourceName(trimmed);
  if (!normalizedName) throw new Error("نام منبع سرمایه نباید خالی باشد.");
  const [row] = await ctx.db
    .insert(capitalSource)
    .values({
      organizationId: ctx.organizationId,
      name: trimmed,
      normalizedName,
      kind: input.kind ?? "personal",
      note: input.note?.trim() || null,
    })
    .onConflictDoUpdate({
      target: [capitalSource.organizationId, capitalSource.normalizedName],
      set: { archived: false },
    })
    .returning();
  return row;
}

export async function updateCapitalSource(
  ctx: WorkspaceCtx,
  id: string,
  patch: { name?: string; kind?: CapitalSourceKind; note?: string | null; archived?: boolean },
) {
  const [current] = await ctx.db
    .select()
    .from(capitalSource)
    .where(and(eq(capitalSource.id, id), eq(capitalSource.organizationId, ctx.organizationId)));
  if (!current) throw new Error("منبع سرمایه در این فضای کاری پیدا نشد.");

  const nextName = patch.name?.trim();
  const nextNorm = nextName ? normalizeSourceName(nextName) : undefined;
  const [row] = await ctx.db
    .update(capitalSource)
    .set({
      ...(nextName ? { name: nextName, normalizedName: nextNorm } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.note !== undefined ? { note: patch.note?.trim() || null } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
    })
    .where(and(eq(capitalSource.id, id), eq(capitalSource.organizationId, ctx.organizationId)))
    .returning();
  return row;
}

/**
 * Replaces allocations for an existing ledger entry (supports retroactive tagging & splitting)
 * without mutating the immutable ledger_entry row itself.
 */
export async function setEntryAllocations(ctx: WorkspaceCtx, ledgerEntryId: string, slices: EntryAllocationInput[]) {
  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const [entry] = await tx
      .select()
      .from(ledgerEntry)
      .where(and(eq(ledgerEntry.id, ledgerEntryId), eq(ledgerEntry.organizationId, ctx.organizationId)));
    if (!entry) throw new Error("رویداد دفتر کل پیدا نشد.");
    if (entry.kind === "reversal") throw new Error("روی رویداد برگشت نمی‌توان منبع سرمایه گذاشت.");

    // Lock the account (or both accounts if this is a matched transfer).
    const linkedEntries = entry.transferGroupId
      ? await tx
          .select()
          .from(ledgerEntry)
          .where(and(eq(ledgerEntry.organizationId, ctx.organizationId), eq(ledgerEntry.transferGroupId, entry.transferGroupId)))
      : [entry];
    const targetAccountIds = [...new Set(linkedEntries.map((row) => row.accountId))].toSorted();
    for (const accId of targetAccountIds) {
      await tx
        .select({ id: brokerageAccount.id })
        .from(brokerageAccount)
        .where(and(eq(brokerageAccount.id, accId), eq(brokerageAccount.organizationId, ctx.organizationId)))
        .for("update");
    }

    await assertSourcesInWorkspace(
      txDb,
      ctx.organizationId,
      slices.map((s) => s.capitalSourceId),
    );

    const isPositionEntry =
      entry.kind === "opening_position" ||
      entry.kind === "buy" ||
      entry.kind === "sell" ||
      entry.kind === "bonus_issue" ||
      ((entry.kind === "transfer_out" || entry.kind === "transfer_in") && Boolean(entry.insCode));

    const mergedBySource = new Map<string, { quantity: bigint | null; amountRial: bigint | null }>();
    for (const slice of slices) {
      const value = isPositionEntry ? slice.quantity : slice.amountRial;
      if (!value || value <= 0n) continue;
      const prev = mergedBySource.get(slice.capitalSourceId);
      if (isPositionEntry) {
        mergedBySource.set(slice.capitalSourceId, { quantity: (prev?.quantity ?? 0n) + value, amountRial: null });
      } else {
        mergedBySource.set(slice.capitalSourceId, { quantity: null, amountRial: (prev?.amountRial ?? 0n) + value });
      }
    }

    const totalLimit = isPositionEntry ? (entry.quantity ?? 0n) : (entry.amountRial ?? 0n);
    const allocatedSum = [...mergedBySource.values()].reduce(
      (sum, item) => sum + (isPositionEntry ? (item.quantity ?? 0n) : (item.amountRial ?? 0n)),
      0n,
    );
    if (allocatedSum > totalLimit) {
      throw new CapitalAllocationError([{ entryId: entry.id, sourceId: UNALLOCATED_SOURCE, code: "allocation_exceeds_entry" }]);
    }

    const targetEntryIds = linkedEntries.map((row) => row.id);
    const { entries, allocations, reallocations } = await loadCapitalEntriesForAccounts(txDb, ctx.organizationId, targetAccountIds);
    const beforeProblems = new Set(replayCapital(entries, allocations, reallocations).problems.map((p) => `${p.entryId}:${p.sourceId}:${p.code}`));

    const nextSlices: CapitalAllocationSlice[] = [
      ...allocations.filter((slice) => !targetEntryIds.includes(slice.ledgerEntryId)),
      ...targetEntryIds.flatMap((entryId) =>
        [...mergedBySource.entries()].map(([capitalSourceId, val]) => ({
          ledgerEntryId: entryId,
          capitalSourceId,
          quantity: val.quantity,
          amountRial: val.amountRial,
        })),
      ),
    ];

    const afterProblems = replayCapital(entries, nextSlices, reallocations).problems;
    const newlyBroken = afterProblems.filter((p) => !beforeProblems.has(`${p.entryId}:${p.sourceId}:${p.code}`));
    if (newlyBroken.length > 0) throw new CapitalAllocationError(newlyBroken);

    await tx
      .delete(ledgerEntryAllocation)
      .where(and(eq(ledgerEntryAllocation.organizationId, ctx.organizationId), inArray(ledgerEntryAllocation.ledgerEntryId, targetEntryIds)));

    if (mergedBySource.size > 0) {
      await tx.insert(ledgerEntryAllocation).values(
        targetEntryIds.flatMap((entryId) =>
          [...mergedBySource.entries()].map(([capitalSourceId, val]) => ({
            organizationId: ctx.organizationId,
            ledgerEntryId: entryId,
            capitalSourceId,
            quantity: val.quantity,
            amountRial: val.amountRial,
          })),
        ),
      );
    }

    return [...mergedBySource.entries()].map(([capitalSourceId, val]) => ({
      capitalSourceId,
      quantity: val.quantity,
      amountRial: val.amountRial,
    }));
  });
}

/**
 * Records an internal transfer of cash or shares between two capital sources inside the same account
 * (including from `null` = unallocated to a named source for initial splitting).
 */
export async function recordSourceReallocation(
  ctx: WorkspaceCtx,
  input: {
    accountId: string;
    date: string;
    fromSourceId: string | null;
    toSourceId: string | null;
    insCode?: string | null;
    quantity?: bigint | null;
    amountRial?: bigint | null;
    note?: string | null;
  },
) {
  if (input.fromSourceId === input.toSourceId) {
    throw new Error("منبع مبدأ و مقصد نباید یکسان باشند.");
  }
  const isShare = Boolean(input.insCode);
  if (isShare && (!input.quantity || input.quantity <= 0n)) throw new Error("تعداد سهم برای انتقال بین منابع باید بیشتر از صفر باشد.");
  if (!isShare && (!input.amountRial || input.amountRial <= 0n)) throw new Error("مبلغ نقد برای انتقال بین منابع باید بیشتر از صفر باشد.");

  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const [account] = await tx
      .select()
      .from(brokerageAccount)
      .where(and(eq(brokerageAccount.id, input.accountId), eq(brokerageAccount.organizationId, ctx.organizationId)))
      .for("update");
    if (!account) throw new Error("حساب کارگزاری در این فضای کاری پیدا نشد.");

    await assertSourcesInWorkspace(
      txDb,
      ctx.organizationId,
      [input.fromSourceId, input.toSourceId].filter((id): id is string => Boolean(id)),
    );

    const { entries, allocations, reallocations } = await loadCapitalEntriesForAccounts(txDb, ctx.organizationId, [input.accountId]);
    const beforeProblems = new Set(replayCapital(entries, allocations, reallocations).problems.map((p) => `${p.entryId}:${p.sourceId}:${p.code}`));

    const candidateId = crypto.randomUUID();
    const candidate: CapitalReallocationEvent = {
      id: candidateId,
      accountId: input.accountId,
      date: input.date,
      seq: Number.MAX_SAFE_INTEGER,
      fromSourceId: input.fromSourceId,
      toSourceId: input.toSourceId,
      insCode: input.insCode ?? null,
      quantity: isShare ? input.quantity! : null,
      amountRial: isShare ? null : input.amountRial!,
      reversesId: null,
      note: input.note?.trim() || null,
    };

    const afterProblems = replayCapital(entries, allocations, [...reallocations, candidate]).problems;
    const newlyBroken = afterProblems.filter((p) => p.entryId === candidateId || !beforeProblems.has(`${p.entryId}:${p.sourceId}:${p.code}`));
    if (newlyBroken.length > 0) throw new CapitalAllocationError(newlyBroken);

    const [inserted] = await tx
      .insert(sourceReallocation)
      .values({
        id: candidateId,
        organizationId: ctx.organizationId,
        accountId: input.accountId,
        occurredOn: input.date,
        fromSourceId: input.fromSourceId,
        toSourceId: input.toSourceId,
        insCode: input.insCode ?? null,
        quantity: isShare ? input.quantity! : null,
        amountRial: isShare ? null : input.amountRial!,
        note: input.note?.trim() || null,
        createdBy: ctx.userId,
      })
      .returning();
    return inserted;
  });
}

export type SourceCashSettlementKind = "sweep_dust_to_unallocated" | "top_up_from_unallocated";

/**
 * Applies a bounded (<= 900,000 Tomans by default) one-click cash settlement between a named capital source
 * and the unallocated pool inside the given workspace context (can participate in an outer DB transaction):
 * - `sweep_dust_to_unallocated`: if the source's cash is in (0, threshold], moves it to unallocated so source cash becomes 0.
 * - `top_up_from_unallocated`: if the source's cash is in [-threshold, 0) and unallocated cash covers the deficit,
 *   moves the exact deficit from unallocated to the source so source cash becomes 0.
 */
export async function settleSourceCashWithUnallocated(
  ctx: WorkspaceCtx,
  input: {
    accountId: string;
    sourceId: string;
    kind: SourceCashSettlementKind;
    date: string;
    thresholdRial?: bigint;
  },
): Promise<{ applied: boolean; amountRial: bigint }> {
  const threshold = input.thresholdRial ?? CAPITAL_CASH_DUST_THRESHOLD_RIAL;
  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const txCtx: WorkspaceCtx = { ...ctx, db: txDb };
    const [acc] = await tx
      .select({ id: brokerageAccount.id })
      .from(brokerageAccount)
      .where(and(eq(brokerageAccount.id, input.accountId), eq(brokerageAccount.organizationId, ctx.organizationId)))
      .for("update");
    if (!acc) throw new Error("حساب کارگزاری در این فضای کاری پیدا نشد.");

    const { entries, allocations, reallocations } = await loadCapitalEntriesForAccounts(txDb, ctx.organizationId, [input.accountId]);
    const state = replayCapital(entries, allocations, reallocations);
    const sourceCash = state.sources.get(input.sourceId)?.byAccount.get(input.accountId)?.cashRial ?? 0n;
    const unallocatedCash = state.sources.get(UNALLOCATED_SOURCE)?.byAccount.get(input.accountId)?.cashRial ?? 0n;

    if (input.kind === "sweep_dust_to_unallocated") {
      if (sourceCash <= 0n || sourceCash > threshold) return { applied: false, amountRial: 0n };
      await recordSourceReallocation(txCtx, {
        accountId: input.accountId,
        date: input.date,
        fromSourceId: input.sourceId,
        toSourceId: null,
        amountRial: sourceCash,
        note: "تسویهٔ خُرده‌نقد باقیمانده با پول آزاد",
      });
      return { applied: true, amountRial: sourceCash };
    }

    if (sourceCash >= 0n) return { applied: false, amountRial: 0n };
    const deficit = -sourceCash;
    if (deficit > threshold) {
      throw new Error(`کسری منبع (${formatToman(deficit)}) از سقف مجاز تسویهٔ سریع (${formatToman(threshold)}) بیشتر است.`);
    }
    if (unallocatedCash < deficit) {
      throw new Error(`نقد پول آزاد (${formatToman(unallocatedCash)}) برای تکمیل کسری ${formatToman(deficit)} کافی نیست.`);
    }
    await recordSourceReallocation(txCtx, {
      accountId: input.accountId,
      date: input.date,
      fromSourceId: null,
      toSourceId: input.sourceId,
      amountRial: deficit,
      note: "تکمیل کسری جزئی منبع از پول آزاد",
    });
    return { applied: true, amountRial: deficit };
  });
}

export async function reverseSourceReallocation(ctx: WorkspaceCtx, reallocationId: string, note?: string) {
  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const [target] = await tx
      .select()
      .from(sourceReallocation)
      .where(and(eq(sourceReallocation.id, reallocationId), eq(sourceReallocation.organizationId, ctx.organizationId)));
    if (!target) throw new Error("انتقال داخلی پیدا نشد.");

    await tx
      .select({ id: brokerageAccount.id })
      .from(brokerageAccount)
      .where(and(eq(brokerageAccount.id, target.accountId), eq(brokerageAccount.organizationId, ctx.organizationId)))
      .for("update");

    const { entries, allocations, reallocations } = await loadCapitalEntriesForAccounts(txDb, ctx.organizationId, [target.accountId]);
    const beforeProblems = new Set(replayCapital(entries, allocations, reallocations).problems.map((p) => `${p.entryId}:${p.sourceId}:${p.code}`));

    const reversalId = crypto.randomUUID();
    const candidate: CapitalReallocationEvent = {
      id: reversalId,
      accountId: target.accountId,
      date: target.occurredOn,
      seq: Number.MAX_SAFE_INTEGER,
      fromSourceId: null,
      toSourceId: null,
      insCode: null,
      quantity: null,
      amountRial: null,
      reversesId: target.id,
      note: note ?? null,
    };

    const afterProblems = replayCapital(entries, allocations, [...reallocations, candidate]).problems;
    const newlyBroken = afterProblems.filter((p) => p.entryId === reversalId || !beforeProblems.has(`${p.entryId}:${p.sourceId}:${p.code}`));
    if (newlyBroken.length > 0) throw new CapitalAllocationError(newlyBroken);

    const [inserted] = await tx
      .insert(sourceReallocation)
      .values({
        id: reversalId,
        organizationId: ctx.organizationId,
        accountId: target.accountId,
        occurredOn: target.occurredOn,
        reversesId: target.id,
        note: note?.trim() || null,
        createdBy: ctx.userId,
      })
      .returning();
    return inserted;
  });
}

/**
 * Records a linked cash or share transfer (تغییر کارگزار ناظر) between two brokerage accounts.
 * Preserves exact weighted-average cost basis and capital source allocations without creating fake P&L or fees.
 */
export async function recordBrokerTransfer(
  ctx: WorkspaceCtx,
  input: {
    fromAccountId: string;
    toAccountId: string;
    date: string;
    arrivalDate?: string;
    insCode?: string;
    quantity?: bigint;
    amountRial?: bigint;
    allocations?: EntryAllocationInput[];
    note?: string;
    source?: "manual" | "proposal";
  },
) {
  if (input.fromAccountId === input.toAccountId) {
    throw new Error("حساب مبدأ و مقصد انتقال نباید یکی باشند.");
  }
  const arrivalDate = input.arrivalDate ?? input.date;
  if (arrivalDate < input.date) {
    throw new Error("تاریخ واریز در حساب مقصد نمی‌تواند قبل از تاریخ خروج از حساب مبدأ باشد.");
  }
  const isShare = Boolean(input.insCode);
  if (isShare && (!input.quantity || input.quantity <= 0n)) throw new Error("تعداد سهم برای انتقال باید بیشتر از صفر باشد.");
  if (!isShare && (!input.amountRial || input.amountRial <= 0n)) throw new Error("مبلغ نقد برای انتقال باید بیشتر از صفر باشد.");

  return ctx.db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    const lockIds = [input.fromAccountId, input.toAccountId].toSorted();
    for (const accId of lockIds) {
      const [acc] = await tx
        .select()
        .from(brokerageAccount)
        .where(and(eq(brokerageAccount.id, accId), eq(brokerageAccount.organizationId, ctx.organizationId)))
        .for("update");
      if (!acc) throw new Error("حساب کارگزاری در این فضای کاری پیدا نشد.");
    }

    if (isShare) {
      const [inst] = await tx.select().from(instrument).where(eq(instrument.insCode, input.insCode!));
      if (!inst) throw new Error(`نماد ${input.insCode} پیدا نشد.`);
    }

    const { entries, allocations, reallocations } = await loadCapitalEntriesForAccounts(txDb, ctx.organizationId, lockIds);

    let resolvedSlices: EntryAllocationInput[] = input.allocations ?? [];
    await assertSourcesInWorkspace(
      txDb,
      ctx.organizationId,
      resolvedSlices.map((s) => s.capitalSourceId),
    );

    const transferGroupId = crypto.randomUUID();
    const outId = crypto.randomUUID();
    const inId = crypto.randomUUID();

    let transferCostRial: bigint | null = null;
    let transferAvgPriceRial: bigint | null = null;

    if (isShare) {
      const fromEntriesUpToDate = entries.filter((entry) => entry.accountId === input.fromAccountId && entry.date <= input.date);
      const fromState = replay(fromEntriesUpToDate.map((entry) => entry.event));
      const held = fromState.positions.get(input.insCode!);
      if (!held || held.quantity < input.quantity!) {
        throw new LedgerRejectedError([{ entryId: outId, code: "insufficient_quantity" }]);
      }
      transferCostRial =
        input.quantity === held.quantity ? held.costRial : (held.costRial * input.quantity!) / held.quantity;
      transferAvgPriceRial = averagePriceRial({ quantity: input.quantity!, costRial: transferCostRial });

      // If no explicit allocations were passed and unallocated does not cover the transferred shares,
      // auto-split proportionally across the sources holding this symbol on the transfer date.
      if (resolvedSlices.length === 0) {
        const capBefore = replayCapital(
          fromEntriesUpToDate,
          allocations,
          reallocations.filter((r) => r.accountId === input.fromAccountId && r.date <= input.date),
        );
        const unallocQty = capBefore.sources.get(UNALLOCATED_SOURCE)?.byAccount.get(input.fromAccountId)?.positions.get(input.insCode!)?.quantity ?? 0n;
        if (unallocQty < input.quantity!) {
          const auto = computeProportionalAllocation(entries, allocations, reallocations, input.fromAccountId, input.insCode!, input.date, input.quantity!);
          resolvedSlices = auto.map((part) => ({ capitalSourceId: part.capitalSourceId, quantity: part.share }));
        }
      }
    }

    const outEvent = isShare
      ? { id: outId, kind: "transfer_out" as const, transferGroupId, insCode: input.insCode!, quantity: input.quantity! }
      : { id: outId, kind: "transfer_out" as const, transferGroupId, amountRial: input.amountRial! };
    const inEvent = isShare
      ? {
          id: inId,
          kind: "transfer_in" as const,
          transferGroupId,
          insCode: input.insCode!,
          quantity: input.quantity!,
          priceRial: transferAvgPriceRial!,
          amountRial: transferCostRial!,
        }
      : { id: inId, kind: "transfer_in" as const, transferGroupId, amountRial: input.amountRial! };

    // Validate both account ledgers cleanly.
    for (const [accId, added] of [
      [input.fromAccountId, { date: input.date, seq: Number.MAX_SAFE_INTEGER - 1, event: outEvent }],
      [input.toAccountId, { date: arrivalDate, seq: Number.MAX_SAFE_INTEGER, event: inEvent }],
    ] as const) {
      const existing = entries.filter((entry) => entry.accountId === accId);
      const before = new Set(replay(existing.map((entry) => entry.event)).problems.map((p) => p.entryId));
      const ordered = [...existing, added].toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
      const problems = replay(ordered.map((entry) => entry.event)).problems;
      const caused = problems.filter((p) => p.entryId === added.event.id || !before.has(p.entryId));
      if (caused.length > 0) throw new LedgerRejectedError(caused);
    }

    // Validate capital sub-ledger replay with both legs + mirrored allocations.
    const nextEntries: CapitalLedgerEntry[] = [
      ...entries,
      { id: outId, accountId: input.fromAccountId, date: input.date, seq: Number.MAX_SAFE_INTEGER - 1, event: outEvent, note: input.note ?? null },
      { id: inId, accountId: input.toAccountId, date: arrivalDate, seq: Number.MAX_SAFE_INTEGER, event: inEvent, note: input.note ?? null },
    ];
    const addedAllocations: CapitalAllocationSlice[] = resolvedSlices
      .filter((slice) => (isShare ? (slice.quantity ?? 0n) > 0n : (slice.amountRial ?? 0n) > 0n))
      .flatMap((slice) => [
        {
          ledgerEntryId: outId,
          capitalSourceId: slice.capitalSourceId,
          quantity: isShare ? slice.quantity! : null,
          amountRial: isShare ? null : slice.amountRial!,
        },
        {
          ledgerEntryId: inId,
          capitalSourceId: slice.capitalSourceId,
          quantity: isShare ? slice.quantity! : null,
          amountRial: isShare ? null : slice.amountRial!,
        },
      ]);

    const beforeCap = new Set(replayCapital(entries, allocations, reallocations).problems.map((p) => `${p.entryId}:${p.sourceId}:${p.code}`));
    const afterCap = replayCapital(nextEntries, [...allocations, ...addedAllocations], reallocations).problems;
    const newlyBrokenCap = afterCap.filter(
      (p) => p.entryId === outId || p.entryId === inId || !beforeCap.has(`${p.entryId}:${p.sourceId}:${p.code}`),
    );
    if (newlyBrokenCap.length > 0) throw new CapitalAllocationError(newlyBrokenCap);

    const note = input.note?.trim() || null;
    const source = input.source ?? "manual";
    const [outRow] = await tx
      .insert(ledgerEntry)
      .values({
        id: outId,
        organizationId: ctx.organizationId,
        accountId: input.fromAccountId,
        kind: "transfer_out",
        occurredOn: input.date,
        insCode: isShare ? input.insCode! : null,
        quantity: isShare ? input.quantity! : null,
        priceRial: null,
        amountRial: isShare ? null : input.amountRial!,
        transferGroupId,
        note,
        source,
        createdBy: ctx.userId,
      })
      .returning();

    const [inRow] = await tx
      .insert(ledgerEntry)
      .values({
        id: inId,
        organizationId: ctx.organizationId,
        accountId: input.toAccountId,
        kind: "transfer_in",
        occurredOn: arrivalDate,
        insCode: isShare ? input.insCode! : null,
        quantity: isShare ? input.quantity! : null,
        priceRial: isShare ? transferAvgPriceRial! : null,
        amountRial: isShare ? transferCostRial! : input.amountRial!,
        transferGroupId,
        note,
        source,
        createdBy: ctx.userId,
      })
      .returning();

    if (addedAllocations.length > 0) {
      await tx.insert(ledgerEntryAllocation).values(
        addedAllocations.map((slice) => ({
          organizationId: ctx.organizationId,
          ledgerEntryId: slice.ledgerEntryId,
          capitalSourceId: slice.capitalSourceId,
          quantity: slice.quantity,
          amountRial: slice.amountRial,
        })),
      );
    }

    return { transferGroupId, outEntry: outRow, inEntry: inRow };
  });
}
