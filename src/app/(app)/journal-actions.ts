"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import {
  checkRulesForTrade,
  createJournalEntry,
  createPersonalRule,
  deletePersonalRule,
  installRulePresets,
  reviewJournalEntry,
  togglePersonalRule,
} from "@/lib/journal/service";
import { liveSources } from "@/lib/market/sources";
import { formInteger, formJalaliDate } from "@/lib/portfolio/input";

export type JournalActionResult = { ok: true; count?: number } | { ok: false; error: string };

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof ForbiddenError) return { ok: false, error: error.message };
  if (error instanceof z.ZodError) return { ok: false, error: "ورودی‌ها کامل یا درست نیستند." };
  console.error("[journal action]", error);
  return { ok: false, error: (error as Error).message || "کار انجام نشد." };
}

function optionalBigint(raw: string | undefined) {
  if (!raw || !raw.trim()) return null;
  const parsed = formInteger().parse(raw);
  return parsed > 0n ? parsed : null;
}

const createEntrySchema = z.object({
  insCode: z.string().optional(),
  symbol: z.string().trim().min(1),
  action: z.enum(["buy", "sell", "hold", "pass"]),
  decidedOn: formJalaliDate(),
  horizon: z.enum(["scalp", "swing", "position", "long_term"]),
  thesis: z.string().trim().min(3),
  invalidation: z.string().optional(),
  preMortem: z.string().optional(),
  entryPriceRial: z.string().optional(),
  stopLossRial: z.string().optional(),
  targetPriceRial: z.string().optional(),
  quantity: z.string().optional(),
  confidence: z.number().int().min(1).max(5),
  emotionalState: z.enum(["calm", "fomo", "anxious", "revenge", "overconfident", "bored"]),
  biases: z.array(z.string()).default([]),
  strategyTags: z.string().optional(),
  reviewOn: z.string().optional(),
});

export async function createJournalEntryAction(input: z.input<typeof createEntrySchema>): Promise<JournalActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = createEntrySchema.parse(input);
    const entryPriceRial = optionalBigint(data.entryPriceRial);
    const stopLossRial = optionalBigint(data.stopLossRial);
    const targetPriceRial = optionalBigint(data.targetPriceRial);
    const quantity = optionalBigint(data.quantity);
    const reviewOn = data.reviewOn?.trim() ? formJalaliDate().parse(data.reviewOn) : null;
    const strategyTags = (data.strategyTags ?? "")
      .split(/[،,]/)
      .map((tag) => tag.trim())
      .filter(Boolean);

    const ruleChecksSnapshot =
      (data.action === "buy" || data.action === "sell") && entryPriceRial && quantity
        ? (
            await checkRulesForTrade(ctx, liveSources, {
              side: data.action,
              insCode: data.insCode || null,
              symbol: data.symbol,
              quantity,
              priceRial: entryPriceRial,
              stopLossRial,
              targetPriceRial,
            })
          ).evaluations
        : [];

    await createJournalEntry(ctx, {
      insCode: data.insCode || null,
      symbol: data.symbol,
      action: data.action,
      decidedOn: data.decidedOn,
      horizon: data.horizon,
      thesis: data.thesis,
      invalidation: data.invalidation,
      preMortem: data.preMortem,
      entryPriceRial,
      stopLossRial,
      targetPriceRial,
      quantity,
      confidence: data.confidence,
      emotionalState: data.emotionalState,
      biases: data.biases,
      strategyTags,
      ruleChecksSnapshot,
      reviewOn,
    });
    revalidatePath("/journal");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const reviewSchema = z.object({
  id: z.uuid(),
  exitPriceRial: z.string().optional(),
  processQuality: z.enum(["good", "bad"]),
  outcomeQuality: z.enum(["good", "bad"]),
  ruleAdherence: z.enum(["followed", "partial", "broken"]),
  lesson: z.string().trim().min(2),
});

export async function reviewJournalEntryAction(input: z.input<typeof reviewSchema>): Promise<JournalActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = reviewSchema.parse(input);
    await reviewJournalEntry(ctx, data.id, {
      exitPriceRial: optionalBigint(data.exitPriceRial),
      processQuality: data.processQuality,
      outcomeQuality: data.outcomeQuality,
      ruleAdherence: data.ruleAdherence,
      lesson: data.lesson,
    });
    revalidatePath("/journal");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

const createRuleSchema = z.object({
  kind: z.enum([
    "max_position_weight_pct",
    "max_sector_weight_pct",
    "min_cash_reserve_pct",
    "min_risk_reward",
    "max_trade_risk_pct",
    "require_stop_loss",
    "max_trades_per_day",
    "checklist",
  ]),
  title: z.string().trim().min(2),
  description: z.string().optional(),
  severity: z.enum(["warn", "hard"]),
  threshold: z.string().optional(),
});

export async function createPersonalRuleAction(input: z.input<typeof createRuleSchema>): Promise<JournalActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = createRuleSchema.parse(input);
    const value = data.threshold?.trim() ? Number(data.threshold.replace(/,/g, "").trim()) : null;
    const params: Record<string, unknown> = {};
    if (data.kind === "max_position_weight_pct" || data.kind === "max_sector_weight_pct" || data.kind === "max_trade_risk_pct") {
      if (!value || value <= 0 || value > 100) return { ok: false, error: "درصد مجاز را بین ۱ تا ۱۰۰ وارد کنید." };
      params.maxPercent = value;
    } else if (data.kind === "min_cash_reserve_pct") {
      if (!value || value <= 0 || value > 100) return { ok: false, error: "حداقل درصد نقدینگی را بین ۱ تا ۱۰۰ وارد کنید." };
      params.minPercent = value;
    } else if (data.kind === "min_risk_reward") {
      if (!value || value <= 0) return { ok: false, error: "حداقل نسبت پاداش به ریسک باید مثبت باشد." };
      params.minRatio = value;
    } else if (data.kind === "max_trades_per_day") {
      if (!value || !Number.isInteger(value) || value <= 0) return { ok: false, error: "سقف تعداد معامله در روز باید عدد صحیح مثبت باشد." };
      params.maxCount = value;
    }
    await createPersonalRule(ctx, {
      kind: data.kind,
      title: data.title,
      description: data.description,
      severity: data.severity,
      params,
    });
    revalidatePath("/journal");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function installRulePresetsAction(): Promise<JournalActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const count = await installRulePresets(ctx);
    revalidatePath("/journal");
    return { ok: true, count };
  } catch (error) {
    return failure(error);
  }
}

export async function togglePersonalRuleAction(input: { id: string; active: boolean }): Promise<JournalActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await togglePersonalRule(ctx, z.uuid().parse(input.id), input.active);
    revalidatePath("/journal");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deletePersonalRuleAction(input: { id: string }): Promise<JournalActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await deletePersonalRule(ctx, z.uuid().parse(input.id));
    revalidatePath("/journal");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
