import { z } from "zod";

const rial = z.int().positive();
export const point = z.strictObject({ time: z.int().positive(), price: rial });
export const zone = z
  .strictObject({ version: z.literal(1), lower: rial, upper: rial })
  .refine((bounds) => bounds.upper >= bounds.lower);
export const pivot = z
  .strictObject({
    version: z.literal(1),
    point,
    kind: z.enum(["high", "low"]),
    confirmedAt: z.int().positive().nullable(),
  })
  .refine((p) => p.confirmedAt === null || p.confirmedAt >= p.point.time);
export const candle = z
  .strictObject({
    time: z.int().positive(),
    open: rial,
    high: rial,
    low: rial,
    close: rial,
    last: rial,
    volume: z.int().nonnegative(),
  })
  .refine((b) => b.high >= Math.max(b.open, b.last) && b.low <= Math.min(b.open, b.last));

export const series = z
  .strictObject({
    version: z.literal(1),
    insCode: z.string().regex(/^\d+$/),
    timeframe: z.literal("1D"),
    adjustment: z.literal("raw"),
    basis: z.enum(["close", "last"]),
    bars: z.array(candle).min(1),
  })
  .refine((s) => s.bars.every((b, i) => !i || b.time > s.bars[i - 1].time));

export const indicator = z.strictObject({
  version: z.literal(1),
  name: z.enum(["SMA", "RSI", "volumeSMA"]),
  period: z.int().min(2).max(250),
});
export const line = z.strictObject({
  id: z.string().min(1),
  revision: z.int().positive(),
  anchor: point,
  kind: z.literal("horizontal"),
});
export const condition = z.strictObject({
  trigger: z.literal("crossAbove"),
  volumeSessions: z.literal(20),
});
export const scenario = z.strictObject({
  version: z.literal(1),
  insCode: z.string().regex(/^\d+$/),
  timeframe: z.literal("1D"),
  adjustment: z.literal("raw"),
  basis: z.enum(["close", "last"]),
  line,
  ...condition.shape,
  distance: z.discriminatedUnion("unit", [
    z.strictObject({ unit: z.literal("percent"), value: z.number().min(0).max(100).multipleOf(0.01) }),
    z.strictObject({ unit: z.literal("rial"), value: z.int().nonnegative() }),
  ]),
  invalidate: z.literal("atOrBelow"),
  allowReentry: z.boolean(),
});
export type Series = z.infer<typeof series>;
export type Candle = z.infer<typeof candle>;
export type Scenario = z.infer<typeof scenario>;

export function resolveLine(ref: Pick<Scenario["line"], "id" | "revision">, current: Scenario["line"]) {
  if (ref.id !== current.id || ref.revision !== current.revision) throw new Error("نسخهٔ خط تغییر کرده است");
  return current;
}
