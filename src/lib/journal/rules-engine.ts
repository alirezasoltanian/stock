import { formatNumberFa } from "@/lib/format";
import { tradeValueRial } from "@/lib/quantity";

import { plannedRiskReward, tradeCapitalRisk } from "./metrics";

export type PersonalRuleKind =
  | "max_position_weight_pct"
  | "max_sector_weight_pct"
  | "min_cash_reserve_pct"
  | "min_risk_reward"
  | "max_trade_risk_pct"
  | "require_stop_loss"
  | "max_trades_per_day"
  | "checklist";

export type RuleSeverity = "warn" | "hard";

export type PersonalRuleRecord = {
  id: string;
  kind: PersonalRuleKind;
  title: string;
  description: string;
  severity: RuleSeverity;
  params: Record<string, unknown>;
  active: boolean;
};

export type PortfolioSnapshot = {
  netWorthRial: bigint;
  cashRial: bigint;
  holdings: {
    insCode: string;
    symbol: string;
    sectorName: string | null;
    valueRial: bigint;
  }[];
  tradesToday: number;
};

export type TradeCandidate = {
  side: "buy" | "sell";
  insCode?: string | null;
  symbol: string;
  sectorName?: string | null;
  quantity: bigint;
  priceRial: bigint;
  stopLossRial?: bigint | null;
  targetPriceRial?: bigint | null;
};

export type RuleEvaluation = {
  ruleId: string;
  kind: PersonalRuleKind;
  title: string;
  severity: RuleSeverity;
  status: "pass" | "fail" | "needs_check";
  message: string;
};

export const RULE_KIND_LABELS: Record<PersonalRuleKind, string> = {
  max_position_weight_pct: "سقف وزن یک نماد (٪)",
  max_sector_weight_pct: "سقف تمرکز یک صنعت (٪)",
  min_cash_reserve_pct: "حداقل نقدینگی سبد (٪)",
  min_risk_reward: "حداقل نسبت پاداش به ریسک (R/R)",
  max_trade_risk_pct: "سقف ریسک سرمایه در یک معامله (٪)",
  require_stop_loss: "الزام تعیین حد ضرر پیش از خرید",
  max_trades_per_day: "سقف تعداد معامله در روز",
  checklist: "چک‌لیست رفتاری / کیفی",
};

export const RULE_PRESETS: Omit<PersonalRuleRecord, "id" | "active">[] = [
  {
    kind: "max_position_weight_pct",
    title: "سقف ۲۰٪ برای هر نماد",
    description: "هیچ سهم یا صندوقی بیش از ۲۰٪ کل سبد نشود تا ریسک تک‌سهم کنترل شود.",
    severity: "hard",
    params: { maxPercent: 20 },
  },
  {
    kind: "max_sector_weight_pct",
    title: "سقف ۳۵٪ تمرکز در یک صنعت",
    description: "همبستگی سهام یک صنعت در بورس ایران بالاست؛ بیش از ۳۵٪ سبد در یک صنعت نباشد.",
    severity: "warn",
    params: { maxPercent: 35 },
  },
  {
    kind: "min_cash_reserve_pct",
    title: "حفظ حداقل ۱۰٪ نقدینگی",
    description: "برای مدیریت بحران و شکار فرصت در صف‌های فروش، حداقل ۱۰٪ سبد نقد یا درآمد ثابت بماند.",
    severity: "warn",
    params: { minPercent: 10 },
  },
  {
    kind: "require_stop_loss",
    title: "الزام تعیین حد ضرر پیش از خرید",
    description: "قبل از کلیک خرید باید نقطهٔ ابطال و حد ضرر مشخص باشد.",
    severity: "hard",
    params: {},
  },
  {
    kind: "min_risk_reward",
    title: "حداقل نسبت پاداش به ریسک ۲",
    description: "ورود به معامله فقط وقتی سودِ هدف دست‌کم ۲ برابر فاصله تا حد ضرر باشد (2R).",
    severity: "hard",
    params: { minRatio: 2 },
  },
  {
    kind: "max_trade_risk_pct",
    title: "حداکثر ۲٪ ریسک سرمایه در هر معامله",
    description: "اگر حد ضرر فعال شود، زیان نباید بیش از ۲٪ کل ارزش سبد باشد.",
    severity: "hard",
    params: { maxPercent: 2 },
  },
  {
    kind: "max_trades_per_day",
    title: "حداکثر ۳ معامله در روز",
    description: "جلوگیری از بیش‌معامله‌گری و معاملات انتقامی در روزهای پرنوسان.",
    severity: "warn",
    params: { maxCount: 3 },
  },
  {
    kind: "checklist",
    title: "پرهیز از ورود روی صف خرید روز سوم",
    description: "اگر سهم دو روز متوالی صف خرید بوده، بدون اصلاح یا گزارش جدید کدال وارد نشو.",
    severity: "warn",
    params: {},
  },
];

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const fmtPct = (value: number) => `${(Math.round(value * 10) / 10).toLocaleString("fa-IR")}٪`;

export function evaluatePersonalRules(
  rules: PersonalRuleRecord[],
  candidate: TradeCandidate,
  snapshot: PortfolioSnapshot,
): RuleEvaluation[] {
  const tradeValue = tradeValueRial(candidate.quantity, candidate.priceRial, candidate.insCode);
  const holdingsTotal = snapshot.holdings.reduce((sum, item) => sum + item.valueRial, 0n);
  // Buying from cash keeps net worth unchanged; if cash wasn't recorded, include the new buy in the denominator.
  const projectedBase = snapshot.netWorthRial > holdingsTotal + tradeValue ? snapshot.netWorthRial : holdingsTotal + tradeValue;

  const evaluations: RuleEvaluation[] = [];

  for (const rule of rules) {
    if (!rule.active) continue;
    const base = { ruleId: rule.id, kind: rule.kind, title: rule.title, severity: rule.severity };

    if (rule.kind === "checklist") {
      evaluations.push({
        ...base,
        status: "needs_check",
        message: rule.description || rule.title,
      });
      continue;
    }

    if (rule.kind === "max_trades_per_day") {
      const limit = num(rule.params.maxCount);
      if (!limit || limit <= 0) continue;
      const nextCount = snapshot.tradesToday + 1;
      evaluations.push({
        ...base,
        status: nextCount > limit ? "fail" : "pass",
        message:
          nextCount > limit
            ? `این معاملهٔ شماره ${formatNumberFa(nextCount)} امروز است و از سقف ${formatNumberFa(limit)} معامله در روز بیشتر می‌شود.`
            : `تعداد معاملهٔ امروز (${formatNumberFa(nextCount)} از ${formatNumberFa(limit)}) در محدودهٔ مجاز است.`,
      });
      continue;
    }

    if (candidate.side !== "buy") {
      continue;
    }

    if (rule.kind === "max_position_weight_pct") {
      const limit = num(rule.params.maxPercent);
      if (!limit || limit <= 0 || projectedBase <= 0n) continue;
      const existing = snapshot.holdings
        .filter((h) => (candidate.insCode ? h.insCode === candidate.insCode : h.symbol === candidate.symbol))
        .reduce((sum, h) => sum + h.valueRial, 0n);
      const weight = (Number(existing + tradeValue) / Number(projectedBase)) * 100;
      evaluations.push({
        ...base,
        status: weight > limit ? "fail" : "pass",
        message:
          weight > limit
            ? `وزن ${candidate.symbol} پس از خرید به ${fmtPct(weight)} می‌رسد (سقف مجاز: ${fmtPct(limit)}).`
            : `وزن ${candidate.symbol} پس از خرید ${fmtPct(weight)} است (سقف: ${fmtPct(limit)}).`,
      });
      continue;
    }

    if (rule.kind === "max_sector_weight_pct") {
      const limit = num(rule.params.maxPercent);
      if (!limit || limit <= 0 || projectedBase <= 0n) continue;
      if (!candidate.sectorName) {
        evaluations.push({
          ...base,
          status: "needs_check",
          message: `صنعت نماد ${candidate.symbol} مشخص نیست؛ تمرکز صنعت را دستی بررسی کنید (سقف: ${fmtPct(limit)}).`,
        });
        continue;
      }
      const existingSector = snapshot.holdings
        .filter((h) => h.sectorName === candidate.sectorName)
        .reduce((sum, h) => sum + h.valueRial, 0n);
      const weight = (Number(existingSector + tradeValue) / Number(projectedBase)) * 100;
      evaluations.push({
        ...base,
        status: weight > limit ? "fail" : "pass",
        message:
          weight > limit
            ? `تمرکز صنعت «${candidate.sectorName}» پس از خرید به ${fmtPct(weight)} می‌رسد (سقف مجاز: ${fmtPct(limit)}).`
            : `تمرکز صنعت «${candidate.sectorName}» پس از خرید ${fmtPct(weight)} است (سقف: ${fmtPct(limit)}).`,
      });
      continue;
    }

    if (rule.kind === "min_cash_reserve_pct") {
      const limit = num(rule.params.minPercent);
      if (!limit || limit <= 0 || snapshot.netWorthRial <= 0n) continue;
      const remainingCash = snapshot.cashRial - tradeValue;
      const remainingPct = (Number(remainingCash) / Number(snapshot.netWorthRial)) * 100;
      evaluations.push({
        ...base,
        status: remainingPct < limit ? "fail" : "pass",
        message:
          remainingPct < limit
            ? `نقدینگی باقی‌مانده پس از خرید به ${fmtPct(remainingPct)} کاهش می‌یابد (حداقل مجاز: ${fmtPct(limit)}).`
            : `نقدینگی باقی‌مانده ${fmtPct(remainingPct)} است (حداقل: ${fmtPct(limit)}).`,
      });
      continue;
    }

    if (rule.kind === "require_stop_loss") {
      const hasValidStop = Boolean(candidate.stopLossRial && candidate.stopLossRial > 0n && candidate.stopLossRial < candidate.priceRial);
      evaluations.push({
        ...base,
        status: hasValidStop ? "pass" : "fail",
        message: hasValidStop
          ? `حد ضرر روی ${formatNumberFa(candidate.stopLossRial!)} ریال ثبت شده است.`
          : "حد ضرر معتبر (پایین‌تر از قیمت خرید) برای این معامله مشخص نشده است.",
      });
      continue;
    }

    if (rule.kind === "min_risk_reward") {
      const minRatio = num(rule.params.minRatio);
      if (!minRatio || minRatio <= 0) continue;
      const rr = plannedRiskReward({
        side: "buy",
        entryPriceRial: candidate.priceRial,
        stopLossRial: candidate.stopLossRial,
        targetPriceRial: candidate.targetPriceRial,
      });
      if (rr === null) {
        evaluations.push({
          ...base,
          status: "needs_check",
          message: `حد ضرر یا قیمت هدف مشخص نیست تا نسبت پاداش به ریسک (حداقل ${minRatio.toLocaleString("fa-IR")}) محاسبه شود.`,
        });
        continue;
      }
      evaluations.push({
        ...base,
        status: rr < minRatio ? "fail" : "pass",
        message:
          rr < minRatio
            ? `نسبت پاداش به ریسک ${(Math.round(rr * 100) / 100).toLocaleString("fa-IR")} کمتر از حداقل مجاز (${minRatio.toLocaleString("fa-IR")}) است.`
            : `نسبت پاداش به ریسک ${(Math.round(rr * 100) / 100).toLocaleString("fa-IR")} در محدودهٔ مجاز است.`,
      });
      continue;
    }

    if (rule.kind === "max_trade_risk_pct") {
      const maxPercent = num(rule.params.maxPercent);
      if (!maxPercent || maxPercent <= 0) continue;
      const risk = tradeCapitalRisk({
        entryPriceRial: candidate.priceRial,
        stopLossRial: candidate.stopLossRial,
        quantity: candidate.quantity,
        netWorthRial: snapshot.netWorthRial,
        insCode: candidate.insCode,
      });
      if (!risk || risk.riskPercent === null) {
        evaluations.push({
          ...base,
          status: "needs_check",
          message: `حد ضرر مشخص نیست تا ریسک سرمایهٔ این معامله (سقف ${fmtPct(maxPercent)}) محاسبه شود.`,
        });
        continue;
      }
      evaluations.push({
        ...base,
        status: risk.riskPercent > maxPercent ? "fail" : "pass",
        message:
          risk.riskPercent > maxPercent
            ? `ریسک این معامله ${fmtPct(risk.riskPercent)} از کل سرمایه (${formatNumberFa(risk.riskRial)} ریال) است که از سقف ${fmtPct(maxPercent)} بیشتر می‌شود.`
            : `ریسک این معامله ${fmtPct(risk.riskPercent)} از کل سرمایه است (سقف: ${fmtPct(maxPercent)}).`,
      });
    }
  }

  return evaluations;
}
