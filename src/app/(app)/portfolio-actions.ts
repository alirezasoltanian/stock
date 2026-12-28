"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Db } from "@/db/types";
import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import { settleSourceCashWithUnallocated } from "@/lib/capital/service";
import { CapitalAllocationError } from "@/lib/capital/allocations";
import { tehranDate } from "@/lib/dates";
import { sendJob } from "@/lib/jobs/send";
import type { LedgerProblemCode } from "@/lib/ledger/engine";
import { ensureInstrument } from "@/lib/market/service";
import { liveSources } from "@/lib/market/sources";
import { formInteger, formJalaliDate } from "@/lib/portfolio/input";
import { insCodeSchema, parseQuantity } from "@/lib/quantity";
import {
  LedgerRejectedError,
  createAccount,
  createBroker,
  createHolder,
  createPortfolio,
  recordCashMove,
  recordOpeningBalance,
  recordTrade,
  reverseEntry,
  setPortfolioAccounts,
} from "@/lib/portfolio/service";

export type ActionResult<T extends Record<string, unknown> = Record<string, never>> = ({ ok: true } & T) | { ok: false; error: string };

const problemMessages: Record<LedgerProblemCode, string> = {
  insufficient_quantity: "تعداد فروش از موجودی این حساب بیشتر است.",
  reversal_target_missing: "رویدادی که می‌خواهید برگردانید پیدا نشد.",
  already_reversed: "این رویداد قبلاً برگردانده شده است.",
  cannot_reverse_reversal: "نمی‌شود یک برگشت را دوباره برگرداند.",
};

async function run<T extends Record<string, unknown> = Record<string, never>>(
  work: () => Promise<T | void>,
  paths: string[] = ["/portfolios", "/dashboard", "/sources"],
): Promise<ActionResult<T>> {
  try {
    const data = await work();
    for (const path of paths) revalidatePath(path, "layout");
    return { ok: true, ...data } as ActionResult<T>;
  } catch (error) {
    if (error instanceof LedgerRejectedError) {
      return { ok: false, error: error.problems.map((problem) => problemMessages[problem.code]).join(" ") };
    }
    if (error instanceof CapitalAllocationError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof ForbiddenError || error instanceof z.ZodError) {
      return { ok: false, error: error instanceof z.ZodError ? "ورودی‌ها کامل یا درست نیستند." : error.message };
    }
    if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
      return { ok: false, error: "این مورد قبلاً ثبت شده است." };
    }
    console.error("[portfolio action]", error);
    return { ok: false, error: (error as Error).message || "کار انجام نشد." };
  }
}

const name = z.string().trim().min(1).max(80);
const uuid = z.uuid();
const integer = formInteger;
const jalaliDate = formJalaliDate();

export async function createHolderAction(input: { name: string }) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await createHolder(ctx, name.parse(input.name));
  });
}

export async function createAccountAction(input: { holderId?: string; holderName?: string; brokerName: string; label?: string }) {
  return run<{ accountId: string }>(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const holderId = input.holderId
      ? uuid.parse(input.holderId)
      : (await createHolder(ctx, name.parse(input.holderName))).id;
    const broker = await createBroker(ctx, name.parse(input.brokerName));
    const account = await createAccount(ctx, { holderId, brokerId: broker.id, label: input.label });
    return { accountId: account.id };
  });
}

export async function createPortfolioAction(input: { name: string; accountIds: string[] }) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await createPortfolio(ctx, { name: name.parse(input.name), accountIds: z.array(uuid).parse(input.accountIds) });
  });
}

export async function setPortfolioAccountsAction(input: { portfolioId: string; accountIds: string[] }) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await setPortfolioAccounts(ctx, uuid.parse(input.portfolioId), z.array(uuid).parse(input.accountIds));
  });
}

const openingSchema = z.object({
  accountId: uuid,
  date: jalaliDate,
  cashRial: integer(),
  positions: z.array(
    z
      .object({ insCode: insCodeSchema, quantity: z.string(), avgPriceRial: integer(1n) })
      .transform((pos, ctx) => {
        try {
          return { ...pos, quantity: parseQuantity(pos.quantity, pos.insCode, 1n) };
        } catch (error) {
          ctx.addIssue({ code: "custom", message: (error as Error).message });
          return z.NEVER;
        }
      }),
  ),
});

export async function recordOpeningBalanceAction(input: z.input<typeof openingSchema>) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = openingSchema.parse(input);
    for (const position of data.positions) await ensureInstrument(ctx.db, liveSources, position.insCode);
    await recordOpeningBalance(ctx, data);
    if (data.date < tehranDate()) {
      for (const position of data.positions) await sendJob("market.backfill", { insCode: position.insCode, from: data.date });
    }
  });
}

const tradeSchema = z
  .object({
    accountId: uuid,
    side: z.enum(["buy", "sell"]),
    insCode: insCodeSchema,
    date: jalaliDate,
    quantity: z.string(),
    priceRial: integer(1n),
    feeRial: z.string().optional().transform((value) => (value?.trim() ? value : undefined)).pipe(integer().optional()),
    strategyTags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
    allocations: z.array(z.object({ capitalSourceId: uuid, quantity: z.string() })).default([]),
    cashAdjustment: z
      .object({
        sourceId: uuid,
        kind: z.enum(["sweep_dust_to_unallocated", "top_up_from_unallocated"]),
      })
      .optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .transform((data, ctx) => {
    try {
      return {
        ...data,
        quantity: parseQuantity(data.quantity, data.insCode, 1n),
        allocations: data.allocations.map((slice) => ({
          capitalSourceId: slice.capitalSourceId,
          quantity: parseQuantity(slice.quantity, data.insCode, 1n),
        })),
      };
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

export async function recordTradeAction(input: z.input<typeof tradeSchema>) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = tradeSchema.parse(input);
    await ensureInstrument(ctx.db, liveSources, data.insCode);
    await ctx.db.transaction(async (tx) => {
      const txCtx = { ...ctx, db: tx as unknown as Db };
      await recordTrade(txCtx, data);
      if (data.side === "buy" && data.cashAdjustment) {
        await settleSourceCashWithUnallocated(txCtx, {
          accountId: data.accountId,
          sourceId: data.cashAdjustment.sourceId,
          kind: data.cashAdjustment.kind,
          date: data.date,
        });
      }
    });
  });
}

const cashSchema = z.object({
  accountId: uuid,
  kind: z.enum(["deposit", "withdrawal", "dividend"]),
  date: jalaliDate,
  amountRial: integer(1n),
  insCode: insCodeSchema.optional(),
  strategyTags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  allocations: z.array(z.object({ capitalSourceId: uuid, amountRial: integer(1n) })).default([]),
  note: z.string().trim().max(1000).optional(),
});

export async function recordCashAction(input: z.input<typeof cashSchema>) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await recordCashMove(ctx, cashSchema.parse(input));
  });
}

export async function reverseEntryAction(input: { entryId: string; note?: string }) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await reverseEntry(ctx, uuid.parse(input.entryId), input.note);
  });
}
