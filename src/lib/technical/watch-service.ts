import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { syncBars } from "@/lib/market/bar-service";
import type { MarketBar } from "@/lib/market/technical-bars";
import { baleLink, instrument, member, supportEvent, supportWatch } from "@/db/schema";
import type { Db } from "@/db/types";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { tehranDate } from "@/lib/dates";
import { ledgerEntry } from "@/db/schema";
import type { BaleClient } from "@/lib/bale/client";
import { indicators, step, summary, type Snapshot, type Session, type WatchRule } from "./support";

export async function readWatches(ctx: WorkspaceCtx) {
  if (!ctx.userId) return [];
  const items = await ctx.db
    .select({
      id: supportWatch.id,
      symbol: instrument.symbol,
      rule: supportWatch.rule,
      latest: supportWatch.latest,
      issue: supportWatch.issue,
      checkedAt: supportWatch.checkedAt,
    })
    .from(supportWatch)
    .innerJoin(instrument, eq(instrument.insCode, supportWatch.insCode))
    .innerJoin(member, eq(supportWatch.memberId, member.id))
    .where(
      and(
        eq(supportWatch.organizationId, ctx.organizationId),
        eq(member.organizationId, ctx.organizationId),
        eq(member.userId, ctx.userId),
      ),
    );
  if (!items.length) return [];
  const events = await ctx.db
    .select()
    .from(supportEvent)
    .where(
      inArray(
        supportEvent.watchId,
        items.map((i) => i.id),
      ),
    )
    .orderBy(desc(supportEvent.day))
    .limit(50);
  return items.map((i) => ({ ...i, events: events.filter((e) => e.watchId === i.id).slice(0, 5) }));
}

// Normalize prices to one continuous scale for RSI. No future factor enters an earlier signal.
export function adjustedSessions(rows: MarketBar[]) {
  const tail = rows.slice(rows.findLastIndex((r) => r.quality !== "valid" || !r.final) + 1);
  let scale = 1;
  const normalized = tail.map((b, i) => {
    if (i && b.factor) scale *= b.factor.numerator / b.factor.denominator;
    return { ...b, scale, price: b.price / scale };
  });
  return indicators(normalized).map((r, i) => ({ ...r, price: tail[i].price, scale: normalized[i].scale }));
}

export function evaluateAdjusted(rule: WatchRule, rows: ReturnType<typeof adjustedSessions>, prior: Snapshot | null) {
  const base = rows.findIndex((r) => r.date === rule.anchorDay);
  if (base < 20 || rows[base].price !== rule.anchorPrice) return null;
  const cursor = prior ? rows.findIndex((r) => r.date === prior.date) : base;
  if (cursor < base || (prior && rows[cursor].price !== prior.price)) return null;
  const levels = (index: number) => rule.supports.map((p) => Math.round((p * rows[index].scale) / rows[base].scale));
  if (prior && prior.levels?.some((v, i) => v !== levels(cursor)[i])) return null;
  const events: Snapshot[] = [];
  let latest = prior;
  for (let i = prior ? cursor + 1 : base; i < rows.length; i++) {
    const supports = levels(i);
    if (supports.some((p) => !Number.isSafeInteger(p) || p <= 0)) return null;
    const { price, date, volumeRatio, rsi } = rows[i];
    latest = { price, date, volumeRatio, rsi, levels: supports, ...step({ ...rule, supports }, price, latest?.states) };
    if (latest.changes.length) events.push(latest);
  }
  return latest ? { events, latest } : null;
}

type Load = (code: string) => Promise<Session[]>;
export async function scanWatches(db: Db, load?: Load, now = new Date(), notify = true) {
  const today = tehranDate(now);
  const subscriptions = await db.selectDistinct({ code: supportWatch.insCode }).from(supportWatch);
  const watchedCodes = new Set(subscriptions.map((s) => s.code));
  const holdings = await db.selectDistinct({ code: ledgerEntry.insCode }).from(ledgerEntry);
  const codes = new Set(
    [...subscriptions, ...holdings].map((r) => r.code).filter((code): code is string => !!code && /^\d+$/.test(code)),
  );
  let failures = 0;
  for (const code of codes) {
    try {
      const stored = load ? null : await syncBars(db, code, now);
      if (!watchedCodes.has(code)) continue;
      if (stored?.length && stored[stored.length - 1].date < tehranDate(new Date(+now - 5 * 86400000))) {
        await db
          .update(supportWatch)
          .set({ issue: "داده قدیمی یا نماد متوقف است؛ وضعیت قبلی حفظ شد.", checkedAt: now })
          .where(eq(supportWatch.insCode, code));
        continue;
      }
      const bars = indicators(stored ?? (await load!(code)).filter((d) => d.date <= today));
      const adjusted = stored ? adjustedSessions(stored) : null;
      if (!bars.length || bars.some((b, i) => i > 0 && bars[i - 1].date >= b.date))
        throw new Error("Missing or unordered data");
      await db.transaction(async (tx) => {
        const watches = await tx.select().from(supportWatch).where(eq(supportWatch.insCode, code)).for("update");
        for (const w of watches) {
          const prior = w.latest;
          if (w.rule.basis === "adjusted-close") {
            const result = adjusted && evaluateAdjusted(w.rule, adjusted, prior);
            if (!result) {
              await tx
                .update(supportWatch)
                .set({ issue: "تعدیل یا سابقه قابل تأیید نیست؛ پایش معلق است.", checkedAt: now })
                .where(eq(supportWatch.id, w.id));
              continue;
            }
            for (const event of result.events) {
              await tx
                .insert(supportEvent)
                .values({
                  watchId: w.id,
                  day: event.date,
                  message: "تعدیل‌شده · " + summary(event, w.rule),
                  due: notify ? now : null,
                })
                .onConflictDoNothing();
            }
            await tx
              .update(supportWatch)
              .set({
                latest: result.latest,
                checkedAt: now,
                issue: result.latest.date < today ? "جلسهٔ جدید موجود نیست" : null,
              })
              .where(eq(supportWatch.id, w.id));
            continue;
          }
          const baseline = prior
            ? bars.findIndex((b) => b.date === prior.date)
            : bars.findLastIndex((b) => b.date < w.start);
          if (baseline < 0 || (prior && bars[baseline].price !== prior.price)) {
            await tx
              .update(supportWatch)
              .set({ issue: "سابقه ناقص یا اصلاح شده است. سطح‌ها را بازبینی کنید.", checkedAt: now })
              .where(eq(supportWatch.id, w.id));
            continue;
          }
          let latest: Snapshot = prior ?? { ...bars[baseline], ...step(w.rule, bars[baseline].price) };
          let issue: string | null = null;
          for (const b of bars.slice(baseline + 1)) {
            if (b.yesterday !== latest.price) {
              issue = "ناپیوستگی قیمت؛ اعتبار حمایت‌های خام را بازبینی کنید.";
              break;
            }
            latest = { ...b, ...step(w.rule, b.price, latest.states) };
            if (latest.changes.length) {
              await tx
                .insert(supportEvent)
                .values({ watchId: w.id, day: b.date, message: summary(latest, w.rule), due: notify ? now : null })
                .onConflictDoNothing();
            }
          }
          await tx
            .update(supportWatch)
            .set({ latest, checkedAt: now, issue: issue ?? (latest.date < today ? "جلسهٔ جدید موجود نیست" : null) })
            .where(eq(supportWatch.id, w.id));
        }
      });
    } catch {
      failures++;
      await db
        .update(supportWatch)
        .set({ issue: "خطای دریافت یا پردازش داده", checkedAt: now })
        .where(eq(supportWatch.insCode, code));
    }
  }
  if (failures) throw new Error("Support scan failures: " + failures);
}

// Claim a short lease before sending. A crashed worker leaves a retryable event.
export async function dispatchWatches(db: Db, bale: Pick<BaleClient, "sendMessage">, now = new Date()) {
  const jobs = await db
    .select({ id: supportEvent.id })
    .from(supportEvent)
    .where(lte(supportEvent.due, now))
    .orderBy(supportEvent.due, supportEvent.day)
    .limit(30);
  for (const job of jobs) {
    const [event] = await db
      .update(supportEvent)
      .set({ due: new Date(+now + 300000), attempts: sql`${supportEvent.attempts}+1` })
      .where(and(eq(supportEvent.id, job.id), lte(supportEvent.due, now)))
      .returning();
    if (!event) continue;
    const [target] = await db
      .select({ chatId: baleLink.baleChatId, symbol: instrument.symbol })
      .from(supportWatch)
      .innerJoin(instrument, eq(instrument.insCode, supportWatch.insCode))
      .innerJoin(
        member,
        and(eq(member.id, supportWatch.memberId), eq(member.organizationId, supportWatch.organizationId)),
      )
      .innerJoin(baleLink, and(eq(member.userId, baleLink.userId), eq(member.organizationId, baleLink.organizationId)))
      .where(and(eq(supportWatch.id, event.watchId), inArray(member.role, ["owner", "editor"])));
    if (!target) {
      await db.update(supportEvent).set({ due: null }).where(eq(supportEvent.id, event.id));
      continue;
    }
    try {
      await bale.sendMessage({ chatId: target.chatId, text: "پایش حمایت " + target.symbol + "\n" + event.message });
    } catch {
      await db
        .update(supportEvent)
        .set({ due: event.attempts >= 5 ? null : new Date(+now + 60000 * 2 ** event.attempts) })
        .where(eq(supportEvent.id, event.id));
      continue;
    }
    await db.update(supportEvent).set({ due: null, sent: new Date() }).where(eq(supportEvent.id, event.id));
  }
}
