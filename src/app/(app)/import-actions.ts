"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import { tehranDate } from "@/lib/dates";
import { parseBrokerPortfolioExcel } from "@/lib/import/broker-excel";
import { readScreenshot, screenshotToImport, screenshotToTrades } from "@/lib/import/screenshot";
import { liveSources } from "@/lib/market/sources";
import { LedgerRejectedError, listAccounts } from "@/lib/portfolio/service";
import { formInteger, formJalaliDate } from "@/lib/portfolio/input";
import { insCodeSchema, parseQuantity } from "@/lib/quantity";
import { creditEntitlement, dismissEntitlement } from "@/lib/proposals/entitlements";
import {
  ProposalNotPendingError,
  approveProposal,
  createOpeningImportProposal,
  createTradeImportProposal,
  getProposal,
  rejectProposal,
  updateCashMove,
  updateOpeningImport,
  updateTradeImport,
} from "@/lib/proposals/service";
import { fileStorage } from "@/lib/storage";

export type ImportResult = { ok: true; proposalId: string } | { ok: false; error: string };
export type ActionResult = { ok: true } | { ok: false; error: string };

const MAX_BYTES = 10 * 1024 * 1024;
const EXCEL_TYPES = ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof ProposalNotPendingError || error instanceof ForbiddenError) return { ok: false, error: error.message };
  if (error instanceof LedgerRejectedError) return { ok: false, error: "دفتر کل این تغییر را نپذیرفت." };
  if (error instanceof z.ZodError) return { ok: false, error: "ورودی‌ها کامل یا درست نیستند." };
  console.error("[import action]", error);
  return { ok: false, error: (error as Error).message || "کار انجام نشد." };
}

/** Reads an uploaded Mofid Excel export or a screenshot and turns it into a proposal to review. */
export async function startImportAction(formData: FormData): Promise<ImportResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const accountId = z.uuid().parse(formData.get("accountId"));
    if (!(await listAccounts(ctx)).some((account) => account.id === accountId)) throw new Error("Account not found in this workspace");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return { ok: false, error: "فایلی انتخاب نشده." };
    if (file.size > MAX_BYTES) return { ok: false, error: "فایل بزرگ‌تر از ۱۰ مگابایت است." };

    const bytes = new Uint8Array(await file.arrayBuffer());
    const isExcel = EXCEL_TYPES.includes(file.type) || file.name.toLowerCase().endsWith(".xlsx");
    const isImage = IMAGE_TYPES.includes(file.type);
    if (!isExcel && !isImage) return { ok: false, error: "فقط فایل اکسل (xlsx) یا تصویر (png، jpg، webp) پذیرفته می‌شود." };

    const stored = await fileStorage().put({
      workspaceId: ctx.organizationId,
      fileName: file.name,
      contentType: file.type || (isExcel ? EXCEL_TYPES[0] : "image/png"),
      body: bytes,
    });

    const today = tehranDate();
    let created;
    if (isExcel) {
      const parsed = await parseBrokerPortfolioExcel(bytes);
      created = await createOpeningImportProposal(ctx, liveSources, {
        accountId,
        source: parsed.source,
        date: today,
        cashRial: null,
        rows: parsed.rows,
        expectedTotalValueRial: parsed.totalValueRial,
        warnings: ["مانده‌ی نقد در خروجی اکسل نیست؛ آن را از پنل کارگزاری بنویسید.", ...parsed.warnings],
        fileKey: stored.key,
      });
    } else {
      const extracted = await readScreenshot(bytes, file.type);
      if (extracted.pageKind === "trades" || extracted.pageKind === "orders") {
        const parsed = screenshotToTrades(extracted, today);
        if (parsed.trades.length === 0) return { ok: false, error: parsed.warnings[0] ?? "از این تصویر معامله‌ای خوانده نشد." };
        created = await createTradeImportProposal(ctx, liveSources, {
          accountId,
          source: "screenshot",
          trades: parsed.trades,
          warnings: parsed.warnings,
          fileKey: stored.key,
        });
      } else {
        const reading = screenshotToImport(extracted);
        if (reading.rows.length === 0) return { ok: false, error: reading.warnings[0] ?? "از این تصویر ردیفی خوانده نشد." };
        created = await createOpeningImportProposal(ctx, liveSources, {
          accountId,
          source: "screenshot",
          date: today,
          cashRial: reading.cashRial,
          rows: reading.rows,
          warnings: reading.warnings,
          fileKey: stored.key,
        });
      }
    }
    revalidatePath("/proposals");
    return { ok: true, proposalId: created.id };
  } catch (error) {
    return failure(error);
  }
}

const editSchema = z.object({
  proposalId: z.uuid(),
  date: formJalaliDate().optional(),
  cashRial: z.string().optional(),
  positions: z.array(z.object({ index: z.number().int().min(0), insCode: insCodeSchema.optional(), excluded: z.boolean().optional() })).optional(),
});

export async function editImportAction(input: z.input<typeof editSchema>): Promise<ActionResult> {
  try {
    const { ctx } = await workspaceCtx({ proposal: ["approve"] });
    const data = editSchema.parse(input);
    const cash = data.cashRial === undefined ? undefined : data.cashRial.trim() === "" ? null : formInteger().parse(data.cashRial);
    await updateOpeningImport(ctx, data.proposalId, { date: data.date, cashRial: cash, positions: data.positions });
    revalidatePath(`/proposals/${data.proposalId}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const editTradeSchema = z.object({
  proposalId: z.uuid(),
  trades: z.array(
    z.object({
      index: z.number().int().min(0),
      insCode: insCodeSchema.optional(),
      side: z.enum(["buy", "sell"]).optional(),
      date: formJalaliDate().optional(),
      quantity: z.string().optional(),
      priceRial: z.string().optional(),
      strategyTags: z.string().optional(),
      allocations: z
        .array(
          z.object({
            capitalSourceId: z.uuid().nullable().optional(),
            sourceName: z.string().max(80).optional(),
            quantity: z.string(),
          }),
        )
        .optional(),
      note: z.string().optional(),
      excluded: z.boolean().optional(),
    }),
  ),
});

export async function editTradeImportAction(input: z.input<typeof editTradeSchema>): Promise<ActionResult> {
  try {
    const { ctx } = await workspaceCtx({ proposal: ["approve"] });
    const data = editTradeSchema.parse(input);
    const current = await getProposal(ctx, data.proposalId);
    const existingTrades = current.kind === "trade_import" ? current.payload.trades : [];
    await updateTradeImport(ctx, data.proposalId, {
      trades: data.trades.map((trade) => {
        const effectiveInsCode = trade.insCode ?? existingTrades[trade.index]?.insCode ?? null;
        return {
          index: trade.index,
          insCode: trade.insCode,
          side: trade.side,
          date: trade.date,
          quantity: trade.quantity === undefined ? undefined : parseQuantity(trade.quantity, effectiveInsCode, 1n),
          priceRial: trade.priceRial === undefined ? undefined : formInteger().parse(trade.priceRial),
          strategyTags:
            trade.strategyTags === undefined
              ? undefined
              : trade.strategyTags
                  .split(/[،,]/)
                  .map((tag) => tag.trim())
                  .filter(Boolean),
          allocations:
            trade.allocations === undefined
              ? undefined
              : trade.allocations.map((slice) => ({
                  capitalSourceId: slice.capitalSourceId ?? null,
                  sourceName: slice.sourceName ?? "",
                  quantity: parseQuantity(slice.quantity, effectiveInsCode, 1n),
                })),
          note: trade.note,
          excluded: trade.excluded,
        };
      }),
    });
    revalidatePath(`/proposals/${data.proposalId}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const editCashMoveSchema = z.object({
  proposalId: z.uuid(),
  moves: z.array(
    z.object({
      index: z.number().int().min(0),
      kind: z.enum(["deposit", "withdrawal", "dividend"]).optional(),
      date: formJalaliDate().optional(),
      amountRial: z.string().optional(),
      strategyTags: z.string().optional(),
      allocations: z
        .array(
          z.object({
            capitalSourceId: z.uuid().nullable().optional(),
            sourceName: z.string().max(80).optional(),
            amountRial: z.string(),
          }),
        )
        .optional(),
      note: z.string().max(1000).optional(),
      excluded: z.boolean().optional(),
    }),
  ),
});

export async function editCashMoveAction(input: z.input<typeof editCashMoveSchema>): Promise<ActionResult> {
  try {
    const { ctx } = await workspaceCtx({ proposal: ["approve"] });
    const data = editCashMoveSchema.parse(input);
    await updateCashMove(ctx, data.proposalId, {
      moves: data.moves.map((move) => ({
        index: move.index,
        kind: move.kind,
        date: move.date,
        amountRial: move.amountRial === undefined ? undefined : formInteger(1n).parse(move.amountRial),
        strategyTags:
          move.strategyTags === undefined
            ? undefined
            : move.strategyTags
                .split(/[،,]/)
                .map((tag) => tag.trim())
                .filter(Boolean),
        allocations:
          move.allocations === undefined
            ? undefined
            : move.allocations.map((slice) => ({
                capitalSourceId: slice.capitalSourceId ?? null,
                sourceName: slice.sourceName ?? "",
                amountRial: formInteger(1n).parse(slice.amountRial),
              })),
        note: move.note,
        excluded: move.excluded,
      })),
    });
    revalidatePath(`/proposals/${data.proposalId}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const decideProposalSchema = z.object({
  proposalId: z.uuid(),
  decision: z.enum(["approve", "reject"]),
  cashAdjustments: z
    .array(
      z.object({
        sourceId: z.uuid(),
        kind: z.enum(["sweep_dust_to_unallocated", "top_up_from_unallocated"]),
      }),
    )
    .max(20)
    .optional(),
});

export async function decideProposalAction(input: z.input<typeof decideProposalSchema>): Promise<ActionResult> {
  try {
    const { ctx } = await workspaceCtx({ proposal: ["approve"] });
    const data = decideProposalSchema.parse(input);
    if (data.decision === "approve") {
      await approveProposal(ctx, liveSources, data.proposalId, new Date(), {
        cashAdjustments: data.cashAdjustments,
      });
    } else {
      await rejectProposal(ctx, data.proposalId);
    }
    for (const path of ["/proposals", "/dashboard", "/portfolios", "/sources"]) revalidatePath(path, "layout");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function resolveEntitlementAction(input: { id: string; decision: "credit" | "dismiss"; date?: string }): Promise<ActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const id = z.uuid().parse(input.id);
    if (input.decision === "credit") await creditEntitlement(ctx, liveSources, id, formJalaliDate().parse(input.date ?? ""));
    else await dismissEntitlement(ctx, id);
    for (const path of ["/dashboard", "/portfolios"]) revalidatePath(path, "layout");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
