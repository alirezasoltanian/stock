import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { entitlement, instrument, priceDaily } from "@/db/schema";
import type { Db } from "@/db/types";
import { attachEntryAllocationsInTx } from "@/lib/capital/allocations";
import { ensureInstrument } from "@/lib/market/service";
import type { MarketSources } from "@/lib/market/sources";
import { recordEntries, type WorkspaceCtx } from "@/lib/portfolio/service";

export async function listEntitlements(ctx: WorkspaceCtx, accountIds: string[], status?: "pending") {
  if (accountIds.length === 0) return [];
  return ctx.db
    .select({
      id: entitlement.id,
      accountId: entitlement.accountId,
      kind: entitlement.kind,
      insCode: entitlement.insCode,
      symbol: instrument.symbol,
      quantity: entitlement.quantity,
      status: entitlement.status,
      createdAt: entitlement.createdAt,
    })
    .from(entitlement)
    .innerJoin(instrument, eq(instrument.insCode, entitlement.insCode))
    .where(
      and(
        eq(entitlement.organizationId, ctx.organizationId),
        inArray(entitlement.accountId, accountIds),
        status ? eq(entitlement.status, status) : undefined,
      ),
    )
    .orderBy(asc(entitlement.createdAt), asc(entitlement.kind));
}

/** Rights trade under their own symbol: the company's symbol followed by «ح». */
async function rightsInstrument(db: Db, sources: MarketSources, companyInsCode: string) {
  const [company] = await db.select().from(instrument).where(eq(instrument.insCode, companyInsCode));
  if (!company) throw new Error("Company instrument not found");
  const symbol = `${company.symbol}ح`;
  const match = (await sources.tsetmc.search(symbol)).find((result) => result.symbol === symbol);
  if (!match) throw new Error(`نماد حق تقدم ${symbol} در TSETMC پیدا نشد.`);
  await ensureInstrument(db, sources, match.insCode);
  return match.insCode;
}

/**
 * The member confirms the shares or rights reached the account. Bonus shares join the
 * company's holding at no cost; rights become a holding of the rights instrument at no cost.
 */
export async function creditEntitlement(ctx: WorkspaceCtx, sources: MarketSources, id: string, date: string) {
  const [item] = await ctx.db
    .select()
    .from(entitlement)
    .where(and(eq(entitlement.id, id), eq(entitlement.organizationId, ctx.organizationId)));
  if (!item) throw new Error("Entitlement not found in this workspace");
  if (item.status !== "pending") throw new Error("This entitlement is no longer pending");
  const target = item.kind === "rights" ? await rightsInstrument(ctx.db, sources, item.insCode) : item.insCode;

  await ctx.db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(entitlement)
      .set({ status: "credited", resolvedAt: new Date() })
      .where(and(eq(entitlement.id, id), eq(entitlement.status, "pending")))
      .returning({ id: entitlement.id });
    if (!claimed) throw new Error("This entitlement is no longer pending");
    const txDb = tx as unknown as Db;
    const [entry] = await recordEntries({ ...ctx, db: txDb }, item.accountId, [
      {
        kind: "bonus_issue",
        occurredOn: date,
        insCode: target,
        quantity: item.quantity,
        note: item.kind === "rights" ? "واریز حق تقدم" : "واریز سهام جایزه",
      },
    ]);
    await attachEntryAllocationsInTx(txDb, ctx.organizationId, item.accountId, entry, [], {
      autoSplitByHoldings: true,
      autoSplitInsCode: item.insCode,
    });
    await tx.update(entitlement).set({ ledgerEntryId: entry.id }).where(eq(entitlement.id, id));
  });
}

export async function dismissEntitlement(ctx: WorkspaceCtx, id: string) {
  const [row] = await ctx.db
    .update(entitlement)
    .set({ status: "dismissed", resolvedAt: new Date() })
    .where(and(eq(entitlement.id, id), eq(entitlement.organizationId, ctx.organizationId), eq(entitlement.status, "pending")))
    .returning({ id: entitlement.id });
  if (!row) throw new Error("This entitlement is no longer pending");
}

/**
 * Pending entitlements with a rough value: bonus shares at the company's last close,
 * rights at the last close minus the 1,000-rial subscription price.
 */
export async function pendingEntitlementsWithValue(ctx: WorkspaceCtx, accountIds: string[]) {
  const items = await listEntitlements(ctx, accountIds, "pending");
  const valued = [];
  for (const item of items) {
    const [last] = await ctx.db
      .select({ closeRial: priceDaily.closeRial })
      .from(priceDaily)
      .where(eq(priceDaily.insCode, item.insCode))
      .orderBy(desc(priceDaily.tradeDate))
      .limit(1);
    const perShare = last ? (item.kind === "rights" ? last.closeRial - 1000n : last.closeRial) : null;
    valued.push({ ...item, estimateRial: perShare !== null && perShare > 0n ? perShare * item.quantity : null });
  }
  return valued;
}
