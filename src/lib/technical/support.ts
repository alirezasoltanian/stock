import { RSI, SMA } from "trading-signals";
import { z } from "zod";

export const watchRule = z
  .strictObject({
    version: z.literal(1),
    basis: z.enum(["raw-close", "adjusted-close"]),
    anchorDay: z.iso.date().optional(),
    anchorPrice: z.int().positive().optional(),
    supports: z
      .array(z.int().positive().max(1e12))
      .min(1)
      .max(10)
      .refine((a) => a.every((v, i) => !i || a[i - 1] > v)),
    percent: z.number().min(0).max(20).multipleOf(0.01),
    thesis: z.string().trim().max(300),
  })
  .refine((r) => r.basis === "raw-close" || (!!r.anchorDay && !!r.anchorPrice));
export type WatchRule = z.infer<typeof watchRule>;
export type Phase = "waiting" | "near" | "broken";
export type Snapshot = {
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
export function step(rule: Pick<WatchRule, "supports" | "percent">, price: number, previous?: Phase[]) {
  const changes: string[] = [];
  const states = rule.supports.map((level, i): Phase => {
    const prior = previous?.[i];
    if (prior === "broken") return prior;
    const now = price < level ? "broken" : price <= top(level, rule.percent) ? "near" : "waiting";
    if (prior && prior !== now) {
      if (now === "near") changes.push("ورود به محدودهٔ حمایت " + level);
      if (now === "broken") changes.push("شکست حمایت " + level);
    }
    return now;
  });
  return { states, changes };
}
export function summary(s: Snapshot, rule: WatchRule) {
  const next = s.states.findIndex((state) => state !== "broken");
  return [
    s.date + " · پایانی " + s.price + " ریال",
    ...s.changes,
    next < 0
      ? "همهٔ حمایت‌ها شکسته شده‌اند"
      : (s.states[next] === "near" ? "در محدودهٔ بررسی " : "حمایت بعدی ") + (s.levels ?? rule.supports)[next],
    "RSI14 " + (s.rsi?.toFixed(1) ?? "—") + " · نسبت حجم به ۲۰ جلسهٔ قبل " + (s.volumeRatio?.toFixed(2) ?? "—"),
  ].join("\n");
}

export type Session = { date: string; price: number; yesterday: number; volume: number };
export function indicators(rows: Session[]) {
  const rsi = new RSI(14),
    volume = new SMA(20);
  let mean: number | null = null;
  return rows.map((row) => {
    const volumeRatio: number | null = mean ? row.volume / mean : null;
    mean = volume.add(row.volume);
    return { ...row, rsi: rsi.add(row.price), volumeRatio };
  });
}
