"use server";

import { createVersion, proposeWatch, decisionLabels, decideWatch, startDay } from "@/lib/technical/proposals";
import { recordOpinion } from "@/lib/technical/journal";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { instrument, member, supportWatch, marketBarSync } from "@/db/schema";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { tehranDate } from "@/lib/dates";
import { liveSources } from "@/lib/market/sources";
import { ensureInstrument } from "@/lib/market/service";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { parseScenario } from "@/lib/technical/scenario-form";

import { revisions, syncBars, verifiedTail } from "@/lib/market/bar-service";
import { adjustedSessions, evaluateAdjusted, cancelQueued } from "@/lib/technical/watch-service";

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
  const rule = parseScenario(form);
  if (!rule || !symbol || symbol.length > 45) return "سطح‌ها، فاصله‌ها و شرط‌های سناریو را بررسی کنید.";
  if (rule.basis === "adjusted-close" && form.get("confirmedDay") !== rule.anchorDay)
    return "مقیاس قیمت را تأیید کنید.";
  const validUntil = String(form.get("until") ?? "") || null;
  const previous = String(form.get("previous") ?? "");
  const note = String(form.get("change") ?? "").trim();
  if (previous && (!z.uuid().safeParse(previous).success || !note || note.length > 300))
    return "دلیل تغییر نسخه را وارد کنید.";
  try {
    const info = await resolveSymbol(ctx, symbol);
    if (!info) return "نماد یکتای بورسی پیدا نشد.";
    const now = new Date();
    const start = startDay(now);
    let latest = null;
    if (rule.basis === "adjusted-close") {
      const [sync] = await ctx.db.select().from(marketBarSync).where(eq(marketBarSync.insCode, info.insCode));
      if (
        !sync?.complete ||
        sync.checkedAt.toISOString() !== form.get("stamp") ||
        +now - +sync.checkedAt > 900000 ||
        sync.lastDay !== rule.anchorDay ||
        form.get("code") !== info.insCode ||
        !sync.lastDay ||
        sync.lastDay < tehranDate(new Date(+now - 5 * 86400000))
      )
        return "داده عوض شده یا قدیمی است. پیش‌نمایش را تکرار کنید.";
      const rows = (await revisions(ctx.db, info.insCode)).map((r) => r.data).filter((b) => b.final);
      latest = evaluateAdjusted(rule, adjustedSessions(rows), null)?.latest;
      if (!latest || latest.date !== sync.lastDay) return "تعدیل یا قیمت مبنا قابل تأیید نیست.";
    }
    if (validUntil && (!z.iso.date().safeParse(validUntil).success || validUntil < start))
      return "پایان اعتبار باید از روز شروع پایش به بعد باشد.";
    if (form.get("mode") === "proposal") {
      await proposeWatch(
        ctx,
        {
          action: previous ? "replace" : "create",
          target: previous || undefined,
          code: info.insCode,
          rule,
          until: validUntil,
          reason: note || rule.thesis,
        },
        now,
      );
      revalidatePath("/technical");
      return "پیشنهاد آماده است. در همین صفحه یا با /proposals در بله تا ۲۴ ساعت تأیید کنید.";
    }
    const ok = await ctx.db.transaction(async (tx) => {
      const [old] = previous
        ? await tx
            .select()
            .from(supportWatch)
            .where(
              and(
                eq(supportWatch.id, previous),
                eq(supportWatch.organizationId, ctx.organizationId),
                eq(supportWatch.memberId, m.id),
                eq(supportWatch.insCode, info.insCode),
              ),
            )
            .for("update")
        : [];
      if (previous && (!old || old.lifecycle === "archived" || old.lifecycle === "expired")) return false;
      if (old) {
        await tx.update(supportWatch).set({ lifecycle: "archived" }).where(eq(supportWatch.id, old.id));
        await cancelQueued(tx, [old.id]);
      }
      await createVersion(tx, {
        organizationId: ctx.organizationId,
        memberId: m.id,
        insCode: info.insCode,
        rule,
        start,
        latest,
        validUntil,
        ...(old ? { family: old.family, revision: old.revision + 1, changeNote: note } : {}),
      });
      return true;
    });
    if (!ok) return "سناریوی انتخابی برای این عضو و نماد قابل تغییر نیست.";
  } catch {
    return "دریافت نماد یا ذخیرهٔ پایش موفق نبود.";
  }
  revalidatePath("/technical");
  return "پایش " + symbol + " ثبت شد.";
}
export async function changeLifecycle(form: FormData) {
  const { ctx, m } = await owner();
  const id = z.uuid().parse(form.get("watch"));
  const action = z.enum(["pause", "resume", "archive"]).parse(form.get("action"));
  const current = action === "resume" ? "paused" : "active";
  const lifecycle = action === "archive" ? "archived" : action === "resume" ? "active" : "paused";
  await ctx.db.transaction(async (tx) => {
    const changed = await tx
      .update(supportWatch)
      .set({
        lifecycle,
        controlVersion: sql`${supportWatch.controlVersion}+1`,
        ...(action === "resume" ? { suspended: true, issue: "در انتظار بازبینی در نوبت بعد" } : {}),
      })
      .where(
        and(
          eq(supportWatch.id, id),
          eq(supportWatch.memberId, m.id),
          eq(supportWatch.organizationId, ctx.organizationId),
          action === "archive" ? undefined : eq(supportWatch.lifecycle, current),
        ),
      )
      .returning({ id: supportWatch.id });
    if (action === "archive")
      await cancelQueued(
        tx,
        changed.map((w) => w.id),
      );
  });
  revalidatePath("/technical");
}

export async function reviewWatchProposal(_old: string, form: FormData) {
  const { ctx } = await owner();
  const result = await decideWatch(
    ctx,
    String(form.get("proposal")),
    z.enum(["approve", "reject"]).parse(form.get("decision")),
  );
  revalidatePath("/technical");
  return decisionLabels[result];
}
export async function saveOpinion(form: FormData) {
  const { ctx } = await owner();
  await recordOpinion(
    ctx,
    String(form.get("watch")),
    String(form.get("opinion") ?? ""),
    String(form.get("evidence") ?? ""),
  );
  revalidatePath("/technical");
}
