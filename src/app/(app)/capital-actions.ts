"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ledgerEntry } from "@/db/schema";
import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import { createFundPool, FundUnitError, recordFundUnitEvent, reverseFundUnitEvent } from "@/lib/capital/fund-service";
import {
  CapitalAllocationError,
  createCapitalSource,
  recordBrokerTransfer,
  recordSourceReallocation,
  reverseSourceReallocation,
  setEntryAllocations,
  updateCapitalSource,
} from "@/lib/capital/service";
import { ensureInstrument } from "@/lib/market/service";
import { liveSources } from "@/lib/market/sources";
import { formInteger, formJalaliDate } from "@/lib/portfolio/input";
import { LedgerRejectedError } from "@/lib/portfolio/service";
import { insCodeSchema, parseQuantity } from "@/lib/quantity";

export type CapitalActionResult<T extends Record<string, unknown> = Record<string, never>> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

async function run<T extends Record<string, unknown> = Record<string, never>>(
  work: () => Promise<T | void>,
  paths: string[] = ["/sources", "/portfolios", "/dashboard"],
): Promise<CapitalActionResult<T>> {
  try {
    const data = await work();
    for (const path of paths) {
      revalidatePath(path);
      revalidatePath(path, "layout");
    }
    return { ok: true, ...data } as CapitalActionResult<T>;
  } catch (error) {
    if (error instanceof CapitalAllocationError || error instanceof FundUnitError || error instanceof ForbiddenError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof LedgerRejectedError) {
      return { ok: false, error: "دفتر کل این تغییر را نپذیرفت (موجودی کافی نیست یا برگشت نامعتبر است)." };
    }
    if (error instanceof z.ZodError) {
      return { ok: false, error: "ورودی‌ها کامل یا درست نیستند." };
    }
    if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
      return { ok: false, error: "این مورد قبلاً ثبت شده است." };
    }
    console.error("[capital action]", error);
    return { ok: false, error: (error as Error).message || "کار انجام نشد." };
  }
}

const uuid = z.uuid();
const jalaliDate = formJalaliDate();
const sourceKindSchema = z.enum(["personal", "family", "goal", "other"]);

const createSourceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: sourceKindSchema.default("personal"),
  note: z.string().trim().max(500).optional(),
});

export async function createCapitalSourceAction(input: z.input<typeof createSourceSchema>) {
  return run<{ sourceId: string; name: string }>(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = createSourceSchema.parse(input);
    const created = await createCapitalSource(ctx, data);
    return { sourceId: created.id, name: created.name };
  });
}

const updateSourceSchema = z.object({
  id: uuid,
  name: z.string().trim().min(1).max(80).optional(),
  kind: sourceKindSchema.optional(),
  note: z.string().trim().max(500).nullable().optional(),
  archived: z.boolean().optional(),
});

export async function updateCapitalSourceAction(input: z.input<typeof updateSourceSchema>) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = updateSourceSchema.parse(input);
    await updateCapitalSource(ctx, data.id, data);
  });
}

const rawAllocationSliceSchema = z.object({
  capitalSourceId: uuid,
  quantity: z.string().optional().transform((v) => (v?.trim() ? v : undefined)),
  amountRial: z.string().optional().transform((v) => (v?.trim() ? v : undefined)).pipe(formInteger(1n).optional()),
});

const setEntryAllocationsSchema = z.object({
  ledgerEntryId: uuid,
  accountId: uuid.optional(),
  slices: z.array(rawAllocationSliceSchema),
});

export async function setEntryAllocationsAction(input: z.input<typeof setEntryAllocationsSchema>) {
  const accountId = input.accountId;
  return run(
    async () => {
      const { ctx } = await workspaceCtx({ portfolio: ["write"] });
      const data = setEntryAllocationsSchema.parse(input);
      const [entry] = await ctx.db
        .select({ insCode: ledgerEntry.insCode })
        .from(ledgerEntry)
        .where(and(eq(ledgerEntry.id, data.ledgerEntryId), eq(ledgerEntry.organizationId, ctx.organizationId)));
      const slices = data.slices.map((slice) => ({
        capitalSourceId: slice.capitalSourceId,
        quantity: slice.quantity ? parseQuantity(slice.quantity, entry?.insCode, 1n) : undefined,
        amountRial: slice.amountRial,
      }));
      await setEntryAllocations(ctx, data.ledgerEntryId, slices);
    },
    ["/sources", "/portfolios", "/dashboard", ...(accountId ? [`/accounts/${accountId}`] : [])],
  );
}

const reallocationSchema = z
  .object({
    accountId: uuid,
    date: jalaliDate,
    fromSourceId: z.string().nullable().transform((v) => (v && v !== "__unallocated__" ? uuid.parse(v) : null)),
    toSourceId: z.string().nullable().transform((v) => (v && v !== "__unallocated__" ? uuid.parse(v) : null)),
    insCode: insCodeSchema.nullable().optional(),
    quantity: z.string().optional().transform((v) => (v?.trim() ? v : undefined)),
    amountRial: z.string().optional().transform((v) => (v?.trim() ? v : undefined)).pipe(formInteger(1n).optional()),
    note: z.string().trim().max(500).optional(),
  })
  .transform((data, ctx) => {
    try {
      return {
        ...data,
        quantity: data.quantity ? parseQuantity(data.quantity, data.insCode, 1n) : undefined,
      };
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

export async function recordSourceReallocationAction(input: z.input<typeof reallocationSchema>) {
  return run(
    async () => {
      const { ctx } = await workspaceCtx({ portfolio: ["write"] });
      const data = reallocationSchema.parse(input);
      await recordSourceReallocation(ctx, {
        accountId: data.accountId,
        date: data.date,
        fromSourceId: data.fromSourceId,
        toSourceId: data.toSourceId,
        insCode: data.insCode ?? null,
        quantity: data.quantity ?? null,
        amountRial: data.amountRial ?? null,
        note: data.note,
      });
    },
    ["/sources", "/portfolios", "/dashboard", `/accounts/${input.accountId}`],
  );
}

export async function reverseSourceReallocationAction(input: { reallocationId: string; accountId?: string; note?: string }) {
  return run(
    async () => {
      const { ctx } = await workspaceCtx({ portfolio: ["write"] });
      await reverseSourceReallocation(ctx, uuid.parse(input.reallocationId), input.note);
    },
    ["/sources", "/portfolios", "/dashboard", ...(input.accountId ? [`/accounts/${input.accountId}`] : [])],
  );
}

const brokerTransferSchema = z
  .object({
    fromAccountId: uuid,
    toAccountId: uuid,
    date: jalaliDate,
    arrivalDate: z.string().optional().transform((v) => (v?.trim() ? v : undefined)).pipe(jalaliDate.optional()),
    insCode: insCodeSchema.optional(),
    quantity: z.string().optional().transform((v) => (v?.trim() ? v : undefined)),
    amountRial: z.string().optional().transform((v) => (v?.trim() ? v : undefined)).pipe(formInteger(1n).optional()),
    allocations: z.array(rawAllocationSliceSchema).default([]),
    note: z.string().trim().max(500).optional(),
  })
  .transform((data, ctx) => {
    try {
      return {
        ...data,
        quantity: data.quantity ? parseQuantity(data.quantity, data.insCode, 1n) : undefined,
        allocations: data.allocations.map((slice) => ({
          capitalSourceId: slice.capitalSourceId,
          quantity: slice.quantity ? parseQuantity(slice.quantity, data.insCode, 1n) : undefined,
          amountRial: slice.amountRial,
        })),
      };
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

export async function recordBrokerTransferAction(input: z.input<typeof brokerTransferSchema>) {
  return run(
    async () => {
      const { ctx } = await workspaceCtx({ portfolio: ["write"] });
      const data = brokerTransferSchema.parse(input);
      if (data.insCode) await ensureInstrument(ctx.db, liveSources, data.insCode);
      await recordBrokerTransfer(ctx, {
        fromAccountId: data.fromAccountId,
        toAccountId: data.toAccountId,
        date: data.date,
        arrivalDate: data.arrivalDate,
        insCode: data.insCode,
        quantity: data.quantity,
        amountRial: data.amountRial,
        allocations: data.allocations,
        note: data.note,
      });
    },
    ["/sources", "/portfolios", "/dashboard", `/accounts/${input.fromAccountId}`, `/accounts/${input.toAccountId}`],
  );
}

const createFundPoolSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopeType: z.enum(["account", "portfolio"]),
  accountId: uuid.optional(),
  portfolioId: uuid.optional(),
  initialUnitPriceRial: z.string().optional().transform((v) => (v?.trim() ? v : undefined)).pipe(formInteger(1n).optional()),
  note: z.string().trim().max(500).optional(),
});

export async function createFundPoolAction(input: z.input<typeof createFundPoolSchema>) {
  return run<{ fundPoolId: string }>(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = createFundPoolSchema.parse(input);
    const created = await createFundPool(ctx, {
      name: data.name,
      accountId: data.scopeType === "account" ? data.accountId : undefined,
      portfolioId: data.scopeType === "portfolio" ? data.portfolioId : undefined,
      initialUnitPriceRial: data.initialUnitPriceRial ?? 10_000n,
      note: data.note,
    });
    return { fundPoolId: created.id };
  });
}

const fundUnitEventSchema = z.object({
  fundPoolId: uuid,
  capitalSourceId: uuid,
  kind: z.enum(["subscription", "redemption"]),
  date: jalaliDate,
  amountRial: formInteger(1n),
  navPerUnitRial: z.string().optional().transform((v) => (v?.trim() ? v : undefined)).pipe(formInteger(1n).optional()),
  syncBrokerLedger: z.boolean().default(false),
  accountIdForLedger: uuid.optional(),
  note: z.string().trim().max(500).optional(),
});

export async function recordFundUnitEventAction(input: z.input<typeof fundUnitEventSchema>) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = fundUnitEventSchema.parse(input);
    await recordFundUnitEvent(ctx, liveSources, data);
  });
}

export async function reverseFundUnitEventAction(input: { eventId: string; note?: string }) {
  return run(async () => {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await reverseFundUnitEvent(ctx, uuid.parse(input.eventId), input.note);
  });
}
