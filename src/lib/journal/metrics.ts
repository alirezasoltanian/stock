import { quantityScale, tradeValueRial } from "@/lib/quantity";

export type DecisionAction = "buy" | "sell" | "hold" | "pass";
export type QualityRating = "good" | "bad";
export type RuleAdherence = "followed" | "partial" | "broken";
export type ProcessOutcomeQuadrant = "deserved_win" | "bad_luck" | "dangerous_win" | "discipline_error";

export const ACTION_LABELS: Record<DecisionAction, string> = {
  buy: "خرید",
  sell: "فروش",
  hold: "نگهداری",
  pass: "صرف‌نظر از ورود",
};

export const HORIZON_LABELS = {
  scalp: "نوسان‌گیری کوتاه‌مدت",
  swing: "میان‌مدت (چند هفته)",
  position: "موقعیتی (چند ماهه)",
  long_term: "بلندمدت بنیادی",
} as const;

export const EMOTION_LABELS = {
  calm: "آرام و منطقی",
  fomo: "فومو / ترس جا ماندن",
  anxious: "مضطرب",
  revenge: "انتقام‌جویی بعد از ضرر",
  overconfident: "اعتمادبه‌نفس کاذب",
  bored: "بی‌حوصلگی",
} as const;

export const BIAS_LABELS: Record<string, string> = {
  fomo: "فومو (جا ماندن)",
  anchoring: "لنگر انداختن روی قیمت قبلی",
  loss_aversion: "زیان‌گریزی (نگه داشتن سهمِ ضررده)",
  confirmation_bias: "سوگیری تأییدی",
  herd_mentality: "پیروی از جوّ بازار / کانال‌ها",
  averaging_down: "میانگین کم کردن بی‌برنامه",
};

export const QUADRANT_LABELS: Record<ProcessOutcomeQuadrant, { title: string; tone: "positive" | "neutral" | "warning" | "negative" }> = {
  deserved_win: { title: "برد شایسته", tone: "positive" },
  bad_luck: { title: "نویز بازار (فرآیند درست)", tone: "neutral" },
  dangerous_win: { title: "برد خطرناک (فرآیند غلط)", tone: "warning" },
  discipline_error: { title: "خطای انضباطی", tone: "negative" },
};

const abs = (n: bigint) => (n < 0n ? -n : n);

/** Planned reward-to-risk ratio: (target - entry) / (entry - stop) for buys. */
export function plannedRiskReward(input: {
  side: "buy" | "sell";
  entryPriceRial: bigint | null | undefined;
  stopLossRial: bigint | null | undefined;
  targetPriceRial: bigint | null | undefined;
}): number | null {
  const { side, entryPriceRial: entry, stopLossRial: stop, targetPriceRial: target } = input;
  if (!entry || !stop || !target || entry <= 0n || stop <= 0n || target <= 0n) return null;
  if (side === "buy") {
    if (stop >= entry || target <= entry) return null;
    return Number(target - entry) / Number(entry - stop);
  }
  if (stop <= entry || target >= entry) return null;
  return Number(entry - target) / Number(stop - entry);
}

/** Realized R-multiple after exit: profit/loss divided by initial 1R risk per share. */
export function realizedRMultiple(input: {
  side: "buy" | "sell";
  entryPriceRial: bigint | null | undefined;
  stopLossRial: bigint | null | undefined;
  exitPriceRial: bigint | null | undefined;
}): number | null {
  const { side, entryPriceRial: entry, stopLossRial: stop, exitPriceRial: exit } = input;
  if (!entry || !stop || !exit || entry <= 0n || stop <= 0n || exit <= 0n) return null;
  if (side === "buy") {
    if (stop >= entry) return null;
    return Number(exit - entry) / Number(entry - stop);
  }
  if (stop <= entry) return null;
  return Number(entry - exit) / Number(stop - entry);
}

/** Total rial capital at risk and its percentage of portfolio net worth. */
export function tradeCapitalRisk(input: {
  entryPriceRial: bigint | null | undefined;
  stopLossRial: bigint | null | undefined;
  quantity: bigint | null | undefined;
  netWorthRial: bigint;
  insCode?: string | null;
}): { riskRial: bigint; riskPercent: number | null } | null {
  const { entryPriceRial: entry, stopLossRial: stop, quantity, netWorthRial, insCode } = input;
  if (!entry || !stop || !quantity || entry <= 0n || stop <= 0n || quantity <= 0n) return null;
  const perShareRisk = abs(entry - stop);
  if (perShareRisk === 0n) return null;
  const riskRial = tradeValueRial(quantity, perShareRisk, insCode);
  const riskPercent = netWorthRial > 0n ? (Number(riskRial) / Number(netWorthRial)) * 100 : null;
  return { riskRial, riskPercent };
}

/** Fixed-fractional position size (in stored quantity units) given total equity, risk percentage, entry and stop-loss. */
export function suggestedPositionSize(input: {
  netWorthRial: bigint;
  riskPercent: number;
  entryPriceRial: bigint;
  stopLossRial: bigint;
  insCode?: string | null;
}): bigint | null {
  const { netWorthRial, riskPercent, entryPriceRial, stopLossRial, insCode } = input;
  const perShareRisk = abs(entryPriceRial - stopLossRial);
  if (netWorthRial <= 0n || !(riskPercent > 0) || perShareRisk === 0n) return null;
  const riskBudgetRial = BigInt(Math.floor((Number(netWorthRial) * riskPercent) / 100));
  return (riskBudgetRial * quantityScale(insCode)) / perShareRisk;
}

export function processOutcomeQuadrant(processQuality: QualityRating, outcomeQuality: QualityRating): ProcessOutcomeQuadrant {
  if (processQuality === "good" && outcomeQuality === "good") return "deserved_win";
  if (processQuality === "good" && outcomeQuality === "bad") return "bad_luck";
  if (processQuality === "bad" && outcomeQuality === "good") return "dangerous_win";
  return "discipline_error";
}

export type JournalSummaryInput = {
  action: DecisionAction;
  entryPriceRial: bigint | null;
  stopLossRial: bigint | null;
  exitPriceRial: bigint | null;
  processQuality: QualityRating | null;
  outcomeQuality: QualityRating | null;
  ruleAdherence: RuleAdherence | null;
  biases: string[];
  reviewOn: string | null;
  reviewedAt: Date | null;
};

export function summarizeJournal(entries: JournalSummaryInput[], todayIso: string) {
  let reviewed = 0;
  let dueForReview = 0;
  let rSum = 0;
  let rCount = 0;
  let followed = 0;
  let adherenceTotal = 0;
  const quadrants = { deservedWin: 0, badLuck: 0, dangerousWin: 0, disciplineError: 0 };
  const biasCounts = new Map<string, number>();

  for (const entry of entries) {
    for (const bias of entry.biases) biasCounts.set(bias, (biasCounts.get(bias) ?? 0) + 1);
    if (entry.reviewedAt) {
      reviewed++;
      if (entry.processQuality && entry.outcomeQuality) {
        const q = processOutcomeQuadrant(entry.processQuality, entry.outcomeQuality);
        if (q === "deserved_win") quadrants.deservedWin++;
        else if (q === "bad_luck") quadrants.badLuck++;
        else if (q === "dangerous_win") quadrants.dangerousWin++;
        else quadrants.disciplineError++;
      }
      if (entry.ruleAdherence) {
        adherenceTotal++;
        if (entry.ruleAdherence === "followed") followed++;
      }
      if (entry.action === "buy" || entry.action === "sell") {
        const r = realizedRMultiple({
          side: entry.action,
          entryPriceRial: entry.entryPriceRial,
          stopLossRial: entry.stopLossRial,
          exitPriceRial: entry.exitPriceRial,
        });
        if (r !== null) {
          rSum += r;
          rCount++;
        }
      }
    } else if (entry.reviewOn && entry.reviewOn <= todayIso) {
      dueForReview++;
    }
  }

  const topBiases = [...biasCounts.entries()]
    .map(([bias, count]) => ({ bias, count }))
    .toSorted((a, b) => b.count - a.count)
    .slice(0, 5);

  return {
    total: entries.length,
    reviewed,
    dueForReview,
    averageR: rCount > 0 ? Math.round((rSum / rCount) * 100) / 100 : null,
    adherenceRate: adherenceTotal > 0 ? followed / adherenceTotal : null,
    quadrants,
    topBiases,
  };
}
