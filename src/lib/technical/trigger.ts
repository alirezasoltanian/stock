import { z } from "zod";

const price = z.int().positive().max(1e12);
const pct = z.number().min(0).max(100).multipleOf(0.01);
const test = z
  .discriminatedUnion("op", [
    z.strictObject({ op: z.enum(["gt", "gte", "lt", "lte", "eq", "crossAbove", "crossBelow", "touch"]), level: price }),
    z.strictObject({ op: z.literal("near"), level: price, percent: pct }),
    z.strictObject({ op: z.literal("inside"), lower: price, upper: price }),
    z.strictObject({ op: z.literal("volumeAboveMean") }),
  ])
  .refine((t) => t.op !== "inside" || t.lower <= t.upper);
export const condition = z.strictObject({ mode: z.enum(["all", "any"]), tests: z.array(test).min(1).max(10) });
export const triggerRule = z.strictObject({
  level: price,
  direction: z.enum(["above", "below"]),
  distance: z.discriminatedUnion("unit", [
    z.strictObject({ unit: z.literal("percent"), value: pct }),
    z.strictObject({ unit: z.literal("rial"), value: z.int().nonnegative().max(1e12) }),
  ]),
  confirm: z.int().min(1).max(50),
  ttl: z.int().min(1).max(1000).optional(),
  volume: z.boolean(),
  reenter: z.boolean(),
  rearm: z.boolean(),
  entry: condition.optional(),
  invalidate: condition.optional(),
});
export type TriggerRule = z.infer<typeof triggerRule>;
export type Observation = {
  date: string;
  price: number;
  high?: number;
  low?: number;
  volumeRatio: number | null;
  scale?: number;
};
export type TriggerState = {
  pattern: "waiting" | "forming" | "confirmed" | "invalidated" | "expired";
  entry: "waiting" | "active" | "outside" | "blocked";
  day: string;
  close: number;
  scale: number;
  count: number;
  age: number;
  breakDay?: string;
  reference?: number;
  breakPrice?: number;
  confirmedAt?: string;
};
export function matches(group: z.infer<typeof condition>, b: Observation, prior?: TriggerState) {
  const scale = b.scale ?? 1;
  const check = (c: z.infer<typeof test>) => {
    if (c.op === "volumeAboveMean") return b.volumeRatio !== null && b.volumeRatio > 1;
    if (c.op === "inside") return b.price >= Math.round(c.lower * scale) && b.price <= Math.round(c.upper * scale);
    const p = Math.round(c.level * scale);
    switch (c.op) {
      case "gt":
        return b.price > p;
      case "lt":
        return b.price < p;
      case "gte":
        return b.price >= p;
      case "lte":
        return b.price <= p;
      case "eq":
        return b.price === p;
      case "crossAbove":
        return !!prior && prior.close <= Math.round(c.level * prior.scale) && b.price > p;
      case "crossBelow":
        return !!prior && prior.close >= Math.round(c.level * prior.scale) && b.price < p;
      case "touch":
        return b.low !== undefined && b.high !== undefined && b.low <= p && b.high >= p;
      case "near":
        return Math.abs(b.price - p) * 10000 <= p * Math.round(c.percent * 100);
    }
  };
  return group.mode === "all" ? group.tests.every(check) : group.tests.some(check);
}
export function triggerBand(rule: TriggerRule, scale: number) {
  const level = Math.round(rule.level * scale);
  if (!Number.isSafeInteger(level) || level <= 0) throw new Error("Invalid scaled level");
  const sign = rule.direction === "above" ? 1 : -1;
  const margin =
    rule.distance.unit === "rial"
      ? Math.round(rule.distance.value * scale)
      : Number((BigInt(level) * BigInt(Math.round(rule.distance.value * 100))) / 10000n);
  const cap = level + sign * margin;
  return { level, sign, margin, cap };
}
export function advanceTrigger(rule: TriggerRule, b: Observation, prior?: TriggerState) {
  const scale = b.scale ?? 1;
  const { level, sign, margin, cap } = triggerBand(rule, scale);
  const delta = sign * (b.price - level);
  const crossed = !!prior && sign * (prior.close - Math.round(rule.level * prior.scale)) <= 0 && delta > 0;
  const changes: string[] = [];
  const state: TriggerState = {
    pattern: "waiting",
    entry: "waiting",
    count: 0,
    age: 0,
    ...prior,
    day: b.date,
    close: b.price,
    scale,
  };
  let fired = false;
  if (prior && prior.day >= b.date) {
    if (prior.day !== b.date || prior.close !== b.price || prior.scale !== scale) throw new Error("Replay required");
    return { state: prior, fired, changes, cap, crossed: false };
  }
  const invalid = rule.invalidate ? matches(rule.invalidate, b, prior) : delta <= 0;
  if (state.pattern === "confirmed") {
    state.age++;
    if (invalid || (rule.ttl !== undefined && state.age >= rule.ttl)) {
      state.pattern = invalid ? "invalidated" : "expired";
      state.entry = "waiting";
      changes.push(invalid ? "ابطال شکست" : "پایان مهلت ورود");
      return { state, fired, changes, cap, crossed };
    }
  } else {
    if (state.pattern === "forming") {
      if (delta <= 0 || invalid) {
        state.pattern = "waiting";
        state.count = 0;
        delete state.breakDay;
        delete state.breakPrice;
        delete state.reference;
      } else state.count++;
    } else if (
      crossed &&
      !invalid &&
      (state.pattern === "waiting" || rule.rearm) &&
      (!rule.volume || (b.volumeRatio ?? 0) > 1)
    ) {
      state.pattern = "forming";
      state.count = 1;
      state.age = 0;
      state.breakDay = b.date;
      state.reference = level;
      state.breakPrice = b.price;
      delete state.confirmedAt;
    }
    if (state.pattern === "forming" && state.count >= rule.confirm) {
      fired = true;
      state.pattern = "confirmed";
      state.confirmedAt = b.date;
      changes.push((sign > 0 ? "شکست مقاومت " : "شکست حمایت ") + state.reference);
    }
  }
  if (state.pattern === "confirmed") {
    const outside = delta < 0 || delta > margin;
    const locked = !rule.reenter && prior?.entry === "outside" && !fired;
    state.entry = outside || locked ? "outside" : rule.entry && !matches(rule.entry, b, prior) ? "blocked" : "active";
    if (!fired && state.entry !== prior?.entry) changes.push(entryLabel[state.entry]);
  }
  return { state, changes, fired, crossed, cap };
}
export const entryLabel = {
  waiting: "در انتظار ورود",
  active: "ورود معتبر طبق قانون",
  outside: "خارج از محدودهٔ ورود",
  blocked: "شرط ورود برقرار نیست",
};
export const patternLabel = {
  waiting: "در انتظار شکست",
  forming: "در انتظار تأیید",
  confirmed: "شکست تأیید شد",
  invalidated: "باطل شده",
  expired: "مهلت تمام شد",
};
