import { advanceTrigger, entryLabel, patternLabel, triggerRule, type Observation, type TriggerState } from "./trigger";
import { SMA } from "trading-signals";
import { WilderRSI } from "./indicators";
import { z } from "zod";

export const watchRule = z
  .strictObject({
    version: z.literal(1),
    basis: z.enum(["raw-close", "adjusted-close"]),
    anchorDay: z.iso.date().optional(),
    anchorPrice: z.int().positive().optional(),
    trigger: triggerRule.optional(),
    margins: z.array(z.number().min(0).max(20).multipleOf(0.01)).max(10).optional(),
    recover: z.boolean().optional(),
    resistance: z.int().positive().max(1e12).optional(),
    supports: z
      .array(z.int().positive().max(1e12))
      .max(10)
      .refine((a) => a.every((v, i) => !i || a[i - 1] > v)),
    percent: z.number().min(0).max(100).multipleOf(0.01),
    thesis: z.string().trim().max(300),
  })
  .refine(
    (r) =>
      (r.supports.length > 0 || !!r.trigger) &&
      (!r.supports.length || r.percent <= 20) &&
      (!r.margins || r.supports.length === r.margins.length),
  )
  .refine((r) => r.basis === "raw-close" || (!!r.anchorDay && !!r.anchorPrice));
export type WatchRule = z.infer<typeof watchRule>;
export type Phase = "waiting" | "near" | "broken";
export type Snapshot = {
  trigger?: TriggerState;
  resistance?: number;
  historyStart?: string;
  samples?: number;
  rsiDelta?: number | null;
  levels?: number[];
  date: string;
  price: number;
  states: Phase[];
  rsi: number | null;
  volumeRatio: number | null;
  changes: string[];
};

export function top(price: number, percent: number) {
  return Number((BigInt(price) * BigInt(10000 + Math.round(percent * 100))) / 10000n);
}
export function step(
  rule: Pick<WatchRule, "supports" | "percent" | "recover" | "margins">,
  price: number,
  previous?: Phase[],
) {
  const changes: string[] = [];
  const states = rule.supports.map((level, i): Phase => {
    const prior = previous?.[i];
    if (prior === "broken" && (!rule.recover || price < level)) return prior;
    if (prior === "broken") changes.push("بازیابی حمایت " + level);
    const now = price < level ? "broken" : price <= top(level, rule.margins?.[i] ?? rule.percent) ? "near" : "waiting";
    if (prior && prior !== now) {
      if (now === "near") changes.push("ورود به محدودهٔ حمایت " + level);
      if (now === "broken") changes.push("شکست حمایت " + level);
    }
    return now;
  });
  return { states, changes };
}
export function advanceWatch(
  rule: WatchRule,
  b: Observation & Pick<Snapshot, "rsi" | "historyStart" | "samples" | "rsiDelta">,
  prior?: Snapshot,
): Snapshot {
  const levels = rule.supports.map((p) => Math.round(p * (b.scale ?? 1)));
  const result = step({ ...rule, supports: levels }, b.price, prior?.states);
  const trigger = rule.trigger ? advanceTrigger(rule.trigger, b, prior?.trigger) : undefined;
  return {
    date: b.date,
    price: b.price,
    volumeRatio: b.volumeRatio,
    rsi: b.rsi,
    historyStart: b.historyStart,
    samples: b.samples,
    rsiDelta: b.rsiDelta,
    levels,
    states: result.states,
    changes: [...result.changes, ...(trigger?.changes ?? [])],
    trigger: trigger?.state,
    resistance: rule.resistance ? Math.round(rule.resistance * (b.scale ?? 1)) : undefined,
  };
}
export function summary(s: Snapshot, rule: WatchRule) {
  const next = s.states.findIndex((state) => state !== "broken");
  return [
    s.date + " · پایانی " + s.price + " ریال",
    ...s.changes,
    ...(s.trigger
      ? [
          patternLabel[s.trigger.pattern] +
            " · " +
            entryLabel[s.trigger.entry] +
            (s.trigger.breakDay
              ? " · شکست " + s.trigger.breakDay + " در " + s.trigger.breakPrice + " · سطح " + s.trigger.reference
              : ""),
        ]
      : []),
    ...(s.resistance ? ["مقاومت " + s.resistance] : []),
    ...(!s.states.length
      ? []
      : [
          next < 0
            ? "همهٔ حمایت‌ها شکسته شده‌اند"
            : (s.states[next] === "near" ? "در محدودهٔ بررسی " : "حمایت بعدی ") + (s.levels ?? rule.supports)[next],
        ]),
    "RSI14 " + (s.rsi?.toFixed(1) ?? "—") + " · نسبت حجم به ۲۰ جلسهٔ قبل " + (s.volumeRatio?.toFixed(2) ?? "—"),
    ...(s.samples
      ? [
          "سابقه از " +
            s.historyStart +
            " · " +
            s.samples +
            " جلسه · " +
            (s.rsiDelta == null
              ? "سابقه برای مقایسهٔ RSI کافی نیست"
              : "اختلاف RSI با ۲۱ جلسهٔ آخر " +
                s.rsiDelta.toFixed(2) +
                (s.rsiDelta >= 1 ? " · حساس به طول سابقه" : "")),
        ]
      : []),
  ].join("\n");
}

export type Session = { high?: number; low?: number; date: string; price: number; yesterday: number; volume: number };
export function indicators(rows: Session[]) {
  const rsi = new WilderRSI(14),
    volume = new SMA(20);
  let mean: number | null = null;
  return rows.map((row, index) => {
    const volumeRatio: number | null = mean ? row.volume / mean : null;
    mean = volume.add(row.volume);
    const value = rsi.add(row.price);
    let rsiDelta: number | null = null;
    if (index >= 21 && value !== null) {
      const recent = new WilderRSI(14);
      for (let j = index - 20; j < index; j++) recent.add(rows[j].price);
      rsiDelta = Math.abs(recent.add(row.price)! - value);
    }
    return { ...row, rsi: value, volumeRatio, historyStart: rows[0].date, samples: index + 1, rsiDelta };
  });
}
