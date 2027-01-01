import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { supportSchedule } from "./schedule";
import { triggerBand } from "./trigger";
import { supportRun, watchJournal, marketBarSync } from "@/db/schema";
import { syncBars, revisions } from "@/lib/market/bar-service";
import type { MarketBar } from "@/lib/market/technical-bars";
import { baleLink, instrument, member, supportEvent, supportWatch } from "@/db/schema";
import type { Db } from "@/db/types";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { tehranDate } from "@/lib/dates";
import { ledgerEntry } from "@/db/schema";
import type { BaleClient } from "@/lib/bale/client";
import { indicators, advanceWatch, summary, type Snapshot, type Session, type WatchRule } from "./support";

export async function cancelQueued(db: Db, ids: string[]) {
  if (!ids.length) return;
  await db
    .update(supportEvent)
    .set({ status: "cancelled", due: null })
    .where(and(inArray(supportEvent.watchId, ids), eq(supportEvent.status, "queued")));
}

const delivery: Record<string, string> = {
  sent: "ارسال با رسید",
  web: "فقط وب",
  queued: "در صف ارسال",
  failed: "ارسال ناموفق",
  unknown: "نتیجهٔ تحویل نامعلوم",
  unlinked: "بدون اتصال یا دسترسی",
  cancelled: "لغو شده",
  sending: "در حال ارسال",
};
export async function readWatches(ctx: WorkspaceCtx) {
  if (!ctx.userId) return [];
  const items = await ctx.db
    .select({
      id: supportWatch.id,
      family: supportWatch.family,
      revision: supportWatch.revision,
      changeNote: supportWatch.changeNote,
      validUntil: supportWatch.validUntil,
      lifecycle: supportWatch.lifecycle,
      start: supportWatch.start,
      symbol: instrument.symbol,
      rule: supportWatch.rule,
      latest: supportWatch.latest,
      issue: supportWatch.issue,
      checkedAt: supportWatch.checkedAt,
      succeededAt: supportWatch.succeededAt,
      suspended: supportWatch.suspended,
      retryAt: supportRun.retryAt,
    })
    .from(supportWatch)
    .leftJoin(supportRun, eq(supportRun.code, supportWatch.insCode))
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
  const rowCap = Math.max(100, items.length * 25);
  const events = await ctx.db
    .select()
    .from(supportEvent)
    .where(
      inArray(
        supportEvent.watchId,
        items.map((i) => i.id),
      ),
    )
    .orderBy(desc(supportEvent.day), desc(supportEvent.revision))
    .limit(rowCap);
  const notes = await ctx.db
    .select()
    .from(watchJournal)
    .where(
      inArray(
        watchJournal.watchId,
        items.map((i) => i.id),
      ),
    )
    .orderBy(desc(watchJournal.revision))
    .limit(rowCap);
  const [link] = await ctx.db
    .select({ id: baleLink.id })
    .from(baleLink)
    .where(and(eq(baleLink.organizationId, ctx.organizationId), eq(baleLink.userId, ctx.userId)));
  return items.map((i) => {
    const t = i.latest?.trigger;
    const rule = i.rule.trigger;
    const band = rule && t ? triggerBand(rule,t.scale) : null;
    const recent = events.filter((e) => e.watchId === i.id);
    const last = recent.find((e) => e.status !== "superseded");
    const journal = notes
      .filter((n) => n.watchId === i.id)
      .map((n) => ({
        ...n,
        superseded: !!n.eventId && recent.some((e) => e.id === n.eventId && e.status === "superseded"),
      }));
    const explanation = [
      i.lifecycle === "active"
        ? ""
        : { paused: "پایش متوقف شده", expired: "اعتبار تمام شده", archived: "نسخه بایگانی شده" }[i.lifecycle],
      i.issue,
      i.latest ? summary(i.latest, i.rule) : "هنوز داده‌ای بررسی نشده",
      band && rule && t
        ? `سطح فعلی ${band.level}، مرز فاصلهٔ مجاز ${band.cap} ریال · تأیید ${t.count} از ${rule.confirm} جلسه` +
          (t.confirmedAt ? " · تأیید در " + t.confirmedAt : "") +
          (rule.ttl && t.pattern === "confirmed" ? " · جلسات باقی‌مانده با احتساب جلسهٔ فعلی " + (rule.ttl - t.age) : "") +
          (!rule.reenter && t.entry === "outside" ? " · بازگشت به محدوده مجاز نیست" : "")
        : "",
      i.latest && !i.latest.changes.length ? "آخرین جلسه تغییر قابل اعلان نداشت." : "",
      !link ? "حساب بله متصل نیست." : "",
      last
        ? "آخرین رویداد " + last.day + " · " + (delivery[last.status] ?? last.status)
        : "از شروع این نسخه رویدادی ثبت نشده.",
    ]
      .filter(Boolean)
      .join("\n");
    return { ...i, explanation, journal, events: recent.slice(0, 5) };
  });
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
  if (prior && !rows.some((r) => r.date === prior.date)) return null;
  const levels = (index: number) => rule.supports.map((p) => Math.round((p * rows[index].scale) / rows[base].scale));
  const events: Snapshot[] = [];
  let latest: Snapshot | null = null;
  for (let i = base; i < rows.length; i++) {
    const supports = levels(i);
    if (supports.some((p) => !Number.isSafeInteger(p) || p <= 0)) return null;
    latest = advanceWatch(rule, { ...rows[i], scale: rows[i].scale / rows[base].scale }, latest ?? undefined);
    if (latest.changes.length) events.push(latest);
  }
  return latest ? { events, latest } : null;
}

// The watch row is locked throughout replay and reconciliation.
async function reconcileEvents(db: Db, watchId: string, expected: Map<string, string>, now: Date, notify: boolean) {
  const history = await db
    .select()
    .from(supportEvent)
    .where(eq(supportEvent.watchId, watchId))
    .orderBy(supportEvent.revision)
    .for("update");
  const current = new Map(history.map((e) => [e.day, e]));
  for (const day of new Set([...current.keys(), ...expected.keys()])) {
    const old = current.get(day);
    const payload = expected.get(day) ?? null;
    if (
      old?.payload === payload ||
      (old?.payload && !old.payload.includes("\nسابقه از ") && old.payload === payload?.split("\nسابقه از ")[0])
    )
      continue;
    const exposed = history.some((e) => e.day === day && (e.sent || e.attemptId));
    if (old)
      await db
        .update(supportEvent)
        .set({ status: "superseded", due: null, analysisDue: null, analysisToken: null })
        .where(eq(supportEvent.id, old.id));
    const cancelled = !payload && !exposed;
    const message = (exposed ? "اصلاحیه · " : "") + (payload ?? "هشدار " + day + " پس از اصلاح داده لغو شد.");
    await db.insert(supportEvent).values({
      watchId,
      day,
      payload,
      message,
      replaces: old?.id,
      revision: (old?.revision ?? 0) + 1,
      analysisDue: cancelled ? null : now,
      status: cancelled ? "cancelled" : notify ? "queued" : "web",
      due: notify && !cancelled ? now : null,
    });
  }
}

async function claimSlot(db: Db, code: string, slot: Date, now: Date) {
  const lease = new Date(+now + 10 * 60000);
  const [run] = await db
    .insert(supportRun)
    .values({ code, slot, attempts: 1, retryAt: lease })
    .onConflictDoUpdate({
      target: supportRun.code,
      set: {
        slot,
        completed: null,
        retryAt: lease,
        attempts: sql`case when support_run.slot=excluded.slot then support_run.attempts+1 else 1 end`,
      },
      setWhere: sql`support_run.slot < excluded.slot or (support_run.slot=excluded.slot and support_run.completed is null and support_run.attempts<5 and support_run.retry_at<=${now.toISOString()}::timestamptz)`,
    })
    .returning();
  return run;
}

type Load = (code: string) => Promise<Session[]>;
export async function scanWatches(
  db: Db,
  load?: Load,
  now = new Date(),
  notify = true,
  scheduled = false,
  pendingOnly = false,
) {
  const today = tehranDate(now);
  const { last: slot } = supportSchedule(now);
  if (scheduled)
    await db
      .insert(supportRun)
      .values({ code: "worker", slot, completed: now })
      .onConflictDoUpdate({ target: supportRun.code, set: { slot, completed: now } });
  await db.transaction(async (tx) => {
    const expired = await tx
      .update(supportWatch)
      .set({ lifecycle: "expired" })
      .where(
        and(inArray(supportWatch.lifecycle, ["paused", "active"]), sql`${supportWatch.validUntil} < ${today}::date`),
      )
      .returning({ id: supportWatch.id });
    await cancelQueued(
      tx,
      expired.map((w) => w.id),
    );
  });
  const active = eq(supportWatch.lifecycle, "active");
  const subscriptions = await db.selectDistinct({ code: supportWatch.insCode }).from(supportWatch).where(active);
  const watched = new Set(subscriptions.map((s) => s.code));
  const holdings = pendingOnly ? [] : await db.selectDistinct({ code: ledgerEntry.insCode }).from(ledgerEntry);
  // Skip settled symbols in one read. The conditional upsert still fences concurrent workers.
  const pending = pendingOnly
    ? await db
        .select()
        .from(marketBarSync)
        .where(and(eq(marketBarSync.complete, true), eq(marketBarSync.evaluationPending, true)))
    : [];
  const codes = new Set(pendingOnly ? pending.map((p) => p.insCode) : [...watched, ...holdings.map((h) => h.code)]);
  const settled = scheduled
    ? await db
        .select({ code: supportRun.code })
        .from(supportRun)
        .where(
          and(
            eq(supportRun.slot, slot),
            sql`(${supportRun.completed} is not null or ${supportRun.attempts}>=5 or ${supportRun.retryAt}>${now.toISOString()}::timestamptz)`,
          ),
        )
    : [];
  for (const item of settled) codes.delete(item.code);
  let failures = 0;
  for (const code of codes) {
    if (!code || !/^\d+$/.test(code)) continue;
    const run = scheduled ? await claimSlot(db, code, slot, now) : null;
    if (scheduled && !run) continue;
    let success = false;
    try {
      const source = pending.find((p) => p.insCode === code);
      const stored = load
        ? null
        : source
          ? (await revisions(db, code)).map((r) => r.data).filter((b) => b.final)
          : await syncBars(db, code, now);
      if (!watched.has(code)) {
        if (stored)
          await db
            .update(marketBarSync)
            .set({ evaluationPending: false })
            .where(and(eq(marketBarSync.insCode, code), eq(marketBarSync.checkedAt, source?.checkedAt ?? now)));
        success = true;
        continue;
      }
      const rows = stored ?? (await load!(code)).filter((d) => d.date <= today);
      if (!rows.length || rows.some((r, i) => i > 0 && rows[i - 1].date >= r.date))
        throw new Error("Missing or unordered data");
      const stale = rows.at(-1)!.date < tehranDate(new Date(+now - 5 * 86400000));
      const adjusted = stored ? adjustedSessions(stored) : null;
      // Raw indicators must not carry a previous scale through a discontinuity.
      const gap = rows.findLastIndex((r, i) => i > 0 && r.yesterday !== rows[i - 1].price);
      const bars = indicators(rows.slice(Math.max(0, gap)));
      success = await db.transaction(async (tx) => {
        if (stored) {
          const [synced] = await tx
            .update(marketBarSync)
            .set({ evaluationPending: false })
            .where(
              and(
                eq(marketBarSync.insCode, code),
                eq(marketBarSync.complete, true),
                pendingOnly ? eq(marketBarSync.evaluationPending, true) : undefined,
                eq(marketBarSync.checkedAt, source?.checkedAt ?? now),
              ),
            )
            .returning();
          if (!synced) return false;
        }
        let ok = true;
        if (run) {
          const [claimedRun] = await tx.select().from(supportRun).where(eq(supportRun.code, code)).for("update");
          if (+claimedRun.slot !== +slot || claimedRun.attempts !== run.attempts) return false;
        }
        const watches = await tx
          .select()
          .from(supportWatch)
          .where(and(active, eq(supportWatch.insCode, code)))
          .for("update");
        for (const w of watches) {
          if (w.checkedAt && w.checkedAt > now) continue;
          const filter = eq(supportWatch.id, w.id);
          const suspend = async (issue: string) => {
            ok = false;
            await tx.update(supportWatch).set({ issue, suspended: true, checkedAt: now }).where(filter);
          };
          if (stale) {
            await suspend("داده قدیمی یا نماد متوقف است؛ وضعیت قبلی حفظ شد.");
            continue;
          }
          let latest: Snapshot;
          const events = new Map<string, string>();
          if (w.rule.basis === "adjusted-close") {
            const result = adjusted && evaluateAdjusted(w.rule, adjusted, w.latest);
            if (!result) {
              await suspend("تعدیل یا سابقه قابل تأیید نیست؛ پایش معلق است.");
              continue;
            }
            latest = result.latest;
            for (const e of result.events) events.set(e.date, "تعدیل‌شده · " + summary(e, w.rule));
          } else {
            const base = bars.findLastIndex((b) => b.date < w.start);
            if (base < 0 || (w.latest && !bars.some((b) => b.date === w.latest?.date))) {
              await suspend(
                gap >= 0
                  ? "ناپیوستگی قیمت؛ اعتبار حمایت‌های خام را بازبینی کنید."
                  : "سابقه ناقص است. سطح‌ها را بازبینی کنید.",
              );
              continue;
            }
            latest = advanceWatch(w.rule, bars[base]);
            for (const b of bars.slice(base + 1)) {
              latest = advanceWatch(w.rule, b, latest);
              if (latest.changes.length) events.set(b.date, summary(latest, w.rule));
            }
          }
          await reconcileEvents(tx, w.id, events, now, notify);
          await tx
            .update(supportWatch)
            .set({
              latest,
              suspended: false,
              checkedAt: now,
              succeededAt: now,
              issue: latest.date < today ? "جلسهٔ جدید موجود نیست" : null,
            })
            .where(filter);
        }
        return ok;
      });
    } catch {
      failures++;
      await db
        .update(supportWatch)
        .set({ issue: "خطای دریافت یا پردازش داده", suspended: true, checkedAt: now })
        .where(
          and(
            active,
            eq(supportWatch.insCode, code),
            sql`(${supportWatch.checkedAt} is null or ${supportWatch.checkedAt} <= ${now.toISOString()}::timestamptz)`,
          ),
        );
    } finally {
      if (run)
        await db
          .update(supportRun)
          .set({
            completed: success ? now : null,
            retryAt: success || run.attempts >= 5 ? null : new Date(+now + 60000 * 2 ** run.attempts),
          })
          .where(and(eq(supportRun.code, code), eq(supportRun.slot, slot), eq(supportRun.attempts, run.attempts)));
    }
  }
  if (failures && !scheduled) throw new Error("Support scan failures: " + failures);
}
// A lost receipt cannot safely be retried. Fence late completions by attempt ID.
export async function dispatchWatches(db: Db, bale: Pick<BaleClient, "sendMessage">, at?: Date) {
  const clock = () => at ?? new Date();
  await db
    .update(supportEvent)
    .set({ status: "unknown", due: null })
    .where(and(eq(supportEvent.status, "sending"), lte(supportEvent.due, clock())));
  const eligible = and(
    eq(supportWatch.lifecycle, "active"),
    sql`(${supportWatch.validUntil} is null or ${supportWatch.validUntil} >= ${tehranDate(clock())}::date)`,
    eq(supportWatch.checkedAt, supportWatch.succeededAt),
    eq(supportWatch.suspended, false),
  );
  const jobs = await db
    .select({ id: supportEvent.id })
    .from(supportEvent)
    .innerJoin(supportWatch, eq(supportWatch.id, supportEvent.watchId))
    .where(and(eligible, eq(supportEvent.status, "queued"), lte(supportEvent.due, clock())))
    .orderBy(supportEvent.due, supportEvent.day)
    .limit(30);
  for (const job of jobs) {
    const now = clock();
    const attemptId = crypto.randomUUID();
    const [event] = await db
      .update(supportEvent)
      .set({ status: "sending", attemptId, due: new Date(+now + 300000), attempts: sql`${supportEvent.attempts}+1` })
      .where(
        and(
          eq(supportEvent.id, job.id),
          eq(supportEvent.status, "queued"),
          lte(supportEvent.due, now),
          inArray(supportEvent.watchId, db.select({ id: supportWatch.id }).from(supportWatch).where(eligible)),
        ),
      )
      .returning();
    if (!event) continue;
    const guard = and(
      eq(supportEvent.id, event.id),
      eq(supportEvent.status, "sending"),
      eq(supportEvent.attemptId, attemptId),
    );
    const [target] = await db
      .select({ chatId: baleLink.baleChatId, symbol: instrument.symbol })
      .from(supportWatch)
      .innerJoin(instrument, eq(instrument.insCode, supportWatch.insCode))
      .innerJoin(
        member,
        and(eq(member.id, supportWatch.memberId), eq(member.organizationId, supportWatch.organizationId)),
      )
      .innerJoin(baleLink, and(eq(member.userId, baleLink.userId), eq(member.organizationId, baleLink.organizationId)))
      .where(and(eligible, eq(supportWatch.id, event.watchId), inArray(member.role, ["owner", "editor"])));

    if (!target) {
      await db
        .update(supportEvent)
        .set({ status: "unlinked", due: null, attemptId: null, attempts: event.attempts - 1 })
        .where(guard);
      continue;
    }
    let receipt;
    try {
      receipt = await bale.sendMessage({
        chatId: target.chatId,
        text:
          "پایش تکنیکال " +
          target.symbol +
          (event.day < tehranDate(clock()) ? " · رویداد گذشته " + event.day : "") +
          "\n" +
          event.message,
      });
    } catch (error) {
      const unknown =
        error instanceof TypeError ||
        (error instanceof Error &&
          /timeout|abort|timed out|ECONNRESET|socket|failed \([25]\d\d\): unknown error/i.test(
            error.name + " " + error.message,
          ));
      const status = unknown ? "unknown" : event.attempts >= 5 ? "failed" : "queued";
      await db
        .update(supportEvent)
        .set({
          status,
          due: status === "queued" ? new Date(+clock() + 60000 * 2 ** event.attempts) : null,
          attemptId: unknown ? attemptId : null,
        })
        .where(guard);
      continue;
    }
    await db
      .update(supportEvent)
      .set(
        receipt?.message_id
          ? { status: "sent", due: null, sent: clock(), receipt: String(receipt.message_id) }
          : { status: "unknown", due: null },
      )
      .where(guard);
  }
}
