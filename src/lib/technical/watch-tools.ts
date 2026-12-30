import { eq } from "drizzle-orm";
import { z } from "zod";
import { instrument } from "@/db/schema";
import { toLatinDigits, tehranDate } from "@/lib/dates";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import type { MarketSources } from "@/lib/market/sources";
import { ensureInstrument } from "@/lib/market/service";
import { syncBars, verifiedTail } from "@/lib/market/bar-service";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { proposeWatch, writer } from "./proposals";
import { parseLevels } from "./levels";
import { watchRule } from "./support";

const amount = z.string().trim().min(1).max(30);
export const watchRequest = z.strictObject({
  action: z.enum(["create", "replace", "pause", "resume", "cancel"]),
  target: z.uuid().optional(),
  symbol: z.string().trim().min(1).max(45).optional(),
  basis: z.enum(["raw-close", "adjusted-close"]).optional(),
  unit: z.enum(["ریال", "تومان", "rial", "toman"]).optional(),
  supports: z.array(amount).max(10).optional(),
  percent: amount.optional(),
  resistance: amount.optional(),
  breakout: z
    .strictObject({
      level: amount,
      direction: z.enum(["above", "below"]),
      distancePercent: amount,
      volume: z.boolean(),
      reenter: z.boolean(),
      rearm: z.boolean(),
      confirm: z.int().min(1).max(50),
      ttl: z.int().positive().optional(),
    })
    .optional(),
  recover: z.boolean().optional(),
  until: z.iso.date().optional(),
  reason: z.string().trim().min(1).max(300),
});
function percent(input: string) {
  const clean = toLatinDigits(input).replace("٫", ".").replace(/[٪%]$/, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) throw new Error("درصد مبهم است.");
  return Number(clean);
}
export async function proposeFromChat(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  request: z.input<typeof watchRequest>,
) {
  const q = watchRequest.parse(request);
  if (q.action !== "create" && !q.target) throw new Error("سناریوی دقیق را انتخاب کنید.");
  if (q.action !== "create" && q.action !== "replace") {
    if (Object.keys(q).some((k) => !["action", "target", "reason"].includes(k)))
      throw new Error("برای مدیریت فقط شناسه و دلیل لازم است.");
    return proposeWatch(ctx, { action: q.action, target: q.target, reason: q.reason });
  }
  if (
    !q.symbol ||
    !q.unit ||
    !q.basis ||
    (!q.supports?.length && !q.breakout) ||
    (q.supports?.length && !q.percent) ||
    (q.action === "create" && q.target)
  )
    throw new Error("نماد، سطح، ریال یا تومان، مبنای قیمت و فاصله را روشن کنید.");
  const factor = q.unit === "تومان" || q.unit === "toman" ? 10 : 1;
  function rial(raw: string) {
    const values = parseLevels([raw]);
    if (values?.length !== 1) throw new Error("هر قیمت را جدا و با واحد مشخص بنویسید.");
    return values[0] * factor;
  }
  const symbol = normalizeFa(q.symbol);
  const supports = (q.supports ?? []).map(rial).toSorted((a, b) => b - a);
  const t = q.breakout;
  const draft = {
    version: 1,
    supports,
    percent: q.percent ? percent(q.percent) : 0,
    thesis: q.reason,
    recover: q.recover,
    resistance: q.resistance ? rial(q.resistance) : undefined,
    trigger: t
      ? {
          level: rial(t.level),
          direction: t.direction,
          confirm: t.confirm,
          rearm: t.rearm,
          reenter: t.reenter,
          volume: t.volume,
          ttl: t.ttl,
          distance: { unit: "percent", value: percent(t.distancePercent) },
        }
      : undefined,
  };
  watchRule.parse({ ...draft, basis: "raw-close" });
  await writer(ctx);
  const cached = await ctx.db.select().from(instrument).where(eq(instrument.symbol, symbol)).limit(2);
  const matches = cached.length
    ? cached
    : (await sources.tsetmc.search(symbol)).filter((i) => i.active && normalizeFa(i.symbol) === symbol);
  if (matches.length !== 1 || !/^\d+$/.test(matches[0].insCode)) throw new Error("نماد یکتای بورسی پیدا نشد.");
  const info = cached[0] ?? (await ensureInstrument(ctx.db, sources, matches[0].insCode));
  if (normalizeFa(info.symbol) !== symbol || !["tse", "ifb"].includes(info.market))
    throw new Error("نماد را بازبینی کنید.");
  const anchor = q.basis === "adjusted-close" ? verifiedTail(await syncBars(ctx.db, info.insCode)).at(-1) : undefined;
  if (anchor && anchor.date < tehranDate(new Date(Date.now() - 5 * 86400000)))
    throw new Error("دادهٔ تعدیل‌شده قدیمی است.");
  const rule = watchRule.parse({ ...draft, basis: q.basis, anchorDay: anchor?.date, anchorPrice: anchor?.price });
  return proposeWatch(ctx, {
    action: q.action,
    code: info.insCode,
    rule,
    target: q.target,
    until: q.until,
    reason: q.reason,
  });
}
