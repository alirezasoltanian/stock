"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { instrument, member, supportWatch, marketBarSync } from "@/db/schema";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { tehranDate, toLatinDigits } from "@/lib/dates";
import { liveSources } from "@/lib/market/sources";
import { ensureInstrument } from "@/lib/market/service";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { watchRule } from "@/lib/technical/support";
import { parseLevels } from "@/lib/technical/levels";

import { revisions, syncBars, verifiedTail } from "@/lib/market/bar-service";
import { adjustedSessions, evaluateAdjusted } from "@/lib/technical/watch-service";

async function owner() {
  const { ctx, user } = await workspaceCtx({ portfolio: ["write"] });
  const [m] = await ctx.db
    .select()
    .from(member)
    .where(and(eq(member.userId, user.id), eq(member.organizationId, ctx.organizationId)));
  if (!m) throw new Error("عضویت پیدا نشد");
  return { ctx, m };
}
async function resolveSymbol(ctx: Awaited<ReturnType<typeof owner>>["ctx"], symbol: string) {
  const cached = await ctx.db.select().from(instrument).where(eq(instrument.symbol, symbol));
  const options =
    cached.length === 1
      ? cached
      : (await liveSources.tsetmc.search(symbol)).filter((i) => i.active && normalizeFa(i.symbol) === symbol);
  if (options.length !== 1 || !/^\d+$/.test(options[0].insCode)) return null;
  const info =
    cached.find((i) => i.insCode === options[0].insCode) ??
    (await ensureInstrument(ctx.db, liveSources, options[0].insCode));
  return normalizeFa(info.symbol) === symbol && ["tse", "ifb"].includes(info.market) ? info : null;
}
export async function previewAdjusted(input: string) {
  const { ctx } = await owner();
  const symbol = z.string().trim().min(1).max(45).parse(normalizeFa(input));
  try {
    const info = await resolveSymbol(ctx, symbol);
    if (!info) return { error: "نماد یکتای بورسی پیدا نشد." } as const;
    const now = new Date();
    const bars = await syncBars(ctx.db, info.insCode, now);
    const recent = verifiedTail(bars);
    const last = recent.at(-1)!;
    if (last.date < tehranDate(new Date(+now - 5 * 86400000)))
      return { error: "آخرین جلسه بیش از پنج روز تقویمی قدمت دارد. پایش فعال نشد." } as const;
    return {
      symbol,
      code: info.insCode,
      day: last.date,
      price: last.price,
      stamp: now.toISOString(),
      bars: recent.slice(-60).map((b) => ({
        time: Date.parse(b.date),
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.price,
        last: b.last,
        volume: b.volume,
      })),
    } as const;
  } catch {
    return { error: "تاریخچهٔ معتبر و پیوسته دریافت نشد. اتصال به TSETMC یا رویدادهای تعدیل را بررسی کنید." } as const;
  }
}

export async function registerWatch(_old: string, form: FormData) {
  const { ctx, m } = await owner();
  const symbol = normalizeFa(String(form.get("symbol") ?? "")).trim();
  const levels = parseLevels(form.getAll("levels").map(String));
  if (!levels) return "هر حمایت را به ریال و با جداکنندهٔ هزارگان معتبر وارد کنید.";
  if (form.get("basis") === "adjusted-close" && form.get("confirmedDay") !== form.get("day"))
    return "مقیاس قیمت را تأیید کنید.";
  const pct = toLatinDigits(String(form.get("percent") ?? ""))
    .trim()
    .replace("٫", ".");
  const rule = watchRule.safeParse({
    version: 1,
    basis: form.get("basis"),
    ...(form.get("basis") === "adjusted-close"
      ? { anchorDay: form.get("day"), anchorPrice: Number(form.get("price")) }
      : {}),
    supports: levels,
    percent: Number(pct),
    thesis: form.get("thesis"),
  });
  if (!symbol || symbol.length > 45 || !pct || !rule.success)
    return "نماد، حمایت‌های یکتا به ریال و درصد بین صفر تا ۲۰ را بررسی کنید.";
  try {
    const info = await resolveSymbol(ctx, symbol);
    if (!info) return "نماد یکتای بورسی پیدا نشد.";
    const now = new Date();
    const hour = Number(
      new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", hour: "2-digit", hourCycle: "h23" }).format(now),
    );
    const start = tehranDate(new Date(+now + (hour >= 13 ? 86400000 : 0)));
    let latest = null;
    if (rule.data.basis === "adjusted-close") {
      const [sync] = await ctx.db.select().from(marketBarSync).where(eq(marketBarSync.insCode, info.insCode));
      if (
        !sync?.complete ||
        sync.checkedAt.toISOString() !== form.get("stamp") ||
        +now - +sync.checkedAt > 900000 ||
        sync.lastDay !== rule.data.anchorDay ||
        form.get("code") !== info.insCode ||
        !sync.lastDay ||
        sync.lastDay < tehranDate(new Date(+now - 5 * 86400000))
      )
        return "داده عوض شده یا قدیمی است. پیش‌نمایش را تکرار کنید.";
      const rows = (await revisions(ctx.db, info.insCode)).map((r) => r.data).filter((b) => b.final);
      latest = evaluateAdjusted(rule.data, adjustedSessions(rows), null)?.latest;
      if (!latest || latest.date !== sync.lastDay) return "تعدیل یا قیمت مبنا قابل تأیید نیست.";
    }
    const [newWatch] = await ctx.db
      .insert(supportWatch)
      .values({
        organizationId: ctx.organizationId,
        memberId: m.id,
        insCode: info.insCode,
        rule: rule.data,
        start,
        latest,
      })
      .onConflictDoNothing()
      .returning();
    if (!newWatch) return "این نماد قبلاً ثبت شده است.";
  } catch {
    return "دریافت نماد یا ذخیرهٔ پایش موفق نبود.";
  }
  revalidatePath("/technical");
  return "پایش " + symbol + " ثبت شد.";
}
export async function removeWatch(form: FormData) {
  const { ctx, m } = await owner();
  const id = z.uuid().parse(form.get("watch"));
  await ctx.db
    .delete(supportWatch)
    .where(
      and(
        eq(supportWatch.id, id),
        eq(supportWatch.memberId, m.id),
        eq(supportWatch.organizationId, ctx.organizationId),
      ),
    );
  revalidatePath("/technical");
}
