"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import { createLinkCode } from "@/lib/bale/link";
import { extractForwardSource, type BranchAllocationMode } from "@/lib/channels/engine";
import {
  applySignalToBranch,
  deleteBranch,
  deleteChannelItemPick,
  forkBranchFromMain,
  ingestChannelItem,
  makeDedupeKey,
  mergeSignalToMainProposal,
  promoteChannelItemPicks,
  setChannelItemPickActive,
  unlinkInboxChannel,
  updateContextCursor,
  type ContextMode,
} from "@/lib/channels/service";
import type { PickStance } from "@/lib/channels/picks-engine";
import { liveSources } from "@/lib/market/sources";
import { formInteger } from "@/lib/portfolio/input";

export type ChannelActionResult =
  | { ok: true; code?: string; proposalId?: string }
  | { ok: false; error: string };

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof ForbiddenError) return { ok: false, error: error.message };
  if (error instanceof z.ZodError) return { ok: false, error: "ورودی‌ها کامل یا درست نیستند." };
  console.error("[channels action]", error);
  return { ok: false, error: (error as Error).message || "کار انجام نشد." };
}

function optionalBigint(raw: string | undefined) {
  if (!raw || !raw.trim()) return null;
  const val = formInteger().parse(raw);
  return val > 0n ? val : null;
}

export async function generateInboxBindCodeAction(): Promise<ChannelActionResult> {
  try {
    const { ctx, user } = await workspaceCtx({ portfolio: ["write"] });
    const issued = await createLinkCode({ ...ctx, userId: user.id });
    return { ok: true, code: issued.code };
  } catch (error) {
    return failure(error);
  }
}

export async function unlinkInboxChannelAction(input: { id: string }): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await unlinkInboxChannel(ctx, z.uuid().parse(input.id));
    revalidatePath("/channels");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function updateContextCursorAction(input: {
  mode?: ContextMode;
  cutNow?: boolean;
  windowDays?: number;
  focusFilter?: string | null;
}): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await updateContextCursor(ctx, {
      mode: input.mode,
      ...(input.cutNow ? { mode: "since" as const, cutAt: new Date() } : {}),
      windowDays: input.windowDays,
      focusFilter: input.focusFilter,
    });
    revalidatePath("/channels");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const pasteSignalSchema = z.object({
  sourceName: z.string().trim().optional(),
  kind: z.enum(["signal_buy", "signal_sell", "analysis", "news"]),
  symbol: z.string().trim().min(1),
  summary: z.string().trim().min(3),
  rawText: z.string().optional(),
  entryPriceRial: z.string().optional(),
  targetPriceRial: z.string().optional(),
  stopLossRial: z.string().optional(),
  trackAsWatchlist: z.boolean().optional(),
  pickStance: z.enum(["bullish", "bearish"]).optional(),
});

function splitSymbols(raw: string): string[] {
  return [...new Set(raw.split(/[,،\n\s]+/).map((s) => s.trim()).filter(Boolean))];
}

export async function pasteChannelSignalAction(input: z.input<typeof pasteSignalSchema>): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = pasteSignalSchema.parse(input);
    const raw = data.rawText?.trim() || data.summary;
    const symbols = splitSymbols(data.symbol);
    if (symbols.length === 0) return { ok: false, error: "حداقل یک نماد معتبر وارد کنید." };
    const source = data.sourceName?.trim()
      ? {
          externalKey: `manual:${data.sourceName.trim().toLowerCase()}`,
          name: data.sourceName.trim(),
          origin: "telegram_copy" as const,
          username: null,
        }
      : extractForwardSource({ text: raw });

    const stance: PickStance = data.pickStance ?? (data.kind === "signal_sell" ? "bearish" : "bullish");
    const shouldAddPicks = data.trackAsWatchlist || (data.kind === "analysis" && symbols.length > 1);

    await ingestChannelItem(ctx, liveSources, {
      dedupeKey: makeDedupeKey({ text: `${source.externalKey}:${symbols.join(",")}:${raw}:${Date.now()}` }),
      source,
      kind: data.kind,
      symbols,
      primarySymbol: symbols[0],
      ...(shouldAddPicks
        ? { picks: symbols.map((sym) => ({ symbol: sym, stance, origin: "manual" as const })) }
        : {}),
      summary: data.summary,
      rawText: raw,
      entryPriceRial: optionalBigint(data.entryPriceRial),
      targetPriceRial: optionalBigint(data.targetPriceRial),
      stopLossRial: optionalBigint(data.stopLossRial),
    });
    revalidatePath("/channels");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function promoteChannelPicksAction(input: {
  itemId: string;
  symbols: string[];
  stance: PickStance;
  note?: string;
}): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const itemId = z.uuid().parse(input.itemId);
    const stance = z.enum(["bullish", "bearish"]).parse(input.stance);
    const symbols = z.array(z.string().trim().min(1)).min(1).max(40).parse(input.symbols);
    await promoteChannelItemPicks(ctx, liveSources, {
      itemId,
      symbols,
      stance,
      note: input.note,
    });
    revalidatePath("/channels");
    revalidatePath(`/channels/posts/${itemId}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function toggleChannelPickActiveAction(input: {
  pickId: string;
  itemId: string;
  active: boolean;
}): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const pickId = z.uuid().parse(input.pickId);
    const itemId = z.uuid().parse(input.itemId);
    await setChannelItemPickActive(ctx, pickId, z.boolean().parse(input.active));
    revalidatePath("/channels");
    revalidatePath(`/channels/posts/${itemId}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteChannelPickAction(input: {
  pickId: string;
  itemId: string;
}): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const pickId = z.uuid().parse(input.pickId);
    const itemId = z.uuid().parse(input.itemId);
    await deleteChannelItemPick(ctx, pickId);
    revalidatePath("/channels");
    revalidatePath(`/channels/posts/${itemId}`);
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const forkBranchSchema = z.object({
  name: z.string().trim().min(2).max(48),
  description: z.string().optional(),
  allocationMode: z.enum(["percent_of_equity", "fixed_amount", "risk_based"]),
  allocationValue: z.string().trim().min(1),
  customVirtualCashRial: z.string().optional(),
});

export async function forkBranchAction(input: z.input<typeof forkBranchSchema>): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = forkBranchSchema.parse(input);
    const allocationValue = formInteger().parse(data.allocationValue);
    if (allocationValue <= 0n) return { ok: false, error: "مقدار تخصیص باید مثبت باشد." };
    const customCash = data.customVirtualCashRial?.trim() ? formInteger().parse(data.customVirtualCashRial) : null;
    await forkBranchFromMain(ctx, liveSources, {
      name: data.name,
      description: data.description,
      allocationMode: data.allocationMode as BranchAllocationMode,
      allocationValue,
      customVirtualCashRial: customCash,
    });
    revalidatePath("/channels");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteBranchAction(input: { branchId: string }): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await deleteBranch(ctx, z.uuid().parse(input.branchId));
    revalidatePath("/channels");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function applySignalToBranchAction(input: {
  branchId: string;
  channelItemId?: string;
  side: "buy" | "sell";
  symbol: string;
  priceRial?: string;
  quantity?: string;
}): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await applySignalToBranch(ctx, liveSources, {
      branchId: z.uuid().parse(input.branchId),
      channelItemId: input.channelItemId ? z.uuid().parse(input.channelItemId) : null,
      side: z.enum(["buy", "sell"]).parse(input.side),
      symbol: z.string().trim().min(1).parse(input.symbol),
      priceRial: optionalBigint(input.priceRial),
      quantity: optionalBigint(input.quantity),
    });
    revalidatePath("/channels");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function mergeSignalToMainAction(input: {
  accountId: string;
  channelItemId?: string;
  side: "buy" | "sell";
  symbol: string;
  quantity: string;
  priceRial: string;
}): Promise<ChannelActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const created = await mergeSignalToMainProposal(ctx, liveSources, {
      accountId: z.uuid().parse(input.accountId),
      channelItemId: input.channelItemId ? z.uuid().parse(input.channelItemId) : null,
      side: z.enum(["buy", "sell"]).parse(input.side),
      symbol: z.string().trim().min(1).parse(input.symbol),
      quantity: formInteger().parse(input.quantity),
      priceRial: formInteger().parse(input.priceRial),
    });
    revalidatePath("/proposals");
    return { ok: true, proposalId: created.id };
  } catch (error) {
    return failure(error);
  }
}
