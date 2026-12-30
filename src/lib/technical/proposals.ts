import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { instrument, member, marketBarSync, supportWatch, watchJournal, watchProposal } from "@/db/schema";
import type { WatchChange } from "@/db/technical-schema";
import type { Db } from "@/db/types";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { tehranDate } from "@/lib/dates";
import { revisions } from "@/lib/market/bar-service";
import { watchRule } from "./support";
import { adjustedSessions, evaluateAdjusted, cancelQueued } from "./watch-service";

export async function writer(ctx: WorkspaceCtx) {
  if (!ctx.userId) throw new Error("عضو وارد نشده است.");
  const [m] = await ctx.db
    .select()
    .from(member)
    .where(
      and(
        eq(member.userId, ctx.userId),
        eq(member.organizationId, ctx.organizationId),
        inArray(member.role, ["owner", "editor"]),
      ),
    )
    .for("share");
  if (!m) throw new Error("اجازهٔ مدیریت پایش ندارید.");
  return m;
}
export function startDay(now: Date) {
  const day = tehranDate(now);
  return +now >= Date.parse(day + "T13:00:00+03:30") ? tehranDate(new Date(+now + 86400000)) : day;
}
const names = {
  create: "ایجاد",
  replace: "جایگزینی",
  pause: "توقف",
  resume: "ادامه و بازپخش",
  cancel: "لغو و بایگانی",
};
function describe(p: WatchChange, old?: typeof supportWatch.$inferSelect) {
  const r = p.rule ?? old!.rule;
  const t = r.trigger;
  return [
    names[p.action] + " پایش " + p.symbol + (old ? " · " + old.family.slice(0, 8) + " نسخه " + old.revision : ""),
    r.basis === "raw-close"
      ? "پایانی خام ریالی"
      : "پایانی تعدیل‌شده بر مبنای " + r.anchorDay + " در " + r.anchorPrice + " ریال",
    r.supports.length
      ? "حمایت‌ها " +
        r.supports.map((v, i) => v + " (" + (r.margins?.[i] ?? r.percent) + "٪)").join("، ") +
        (r.recover ? " · با بازیابی" : "")
      : "",
    r.resistance ? "مقاومت " + r.resistance : "",
    t
      ? [
          "شکست " + (t.direction === "above" ? "صعودی" : "نزولی") + " " + t.level,
          "فاصله " + t.distance.value + (t.distance.unit === "rial" ? " ریال" : "٪"),
          "تأیید " + t.confirm + " جلسه",
          t.volume ? "با حجم بالاتر از میانگین ۲۰ جلسه" : "بدون شرط حجم",
          t.reenter ? "بازگشت مجاز" : "بدون بازگشت",
          t.rearm ? "شکست بعدی مجاز" : "یک بار",
          t.ttl ? "مهلت " + t.ttl + " جلسه" : "بدون مهلت ورود",
          t.entry ? "شرط ورود " + JSON.stringify(t.entry) : "",
          t.invalidate ? "ابطال " + JSON.stringify(t.invalidate) : "ابطال با برگشت به سطح",
        ]
          .filter(Boolean)
          .join(" · ")
      : "",
    "اعتبار پایش " + ((p.rule ? p.until : old?.validUntil) ?? "بدون انقضا"),
    r.thesis,
    p.reason !== r.thesis ? p.reason : "",
    "بررسی روزانه · وب و بلهٔ شخصی در صورت اتصال",
  ]
    .filter(Boolean)
    .join("\n");
}
async function target(db: Db, org: string, owner: string, id: string) {
  const [row] = await db
    .select()
    .from(supportWatch)
    .where(
      and(
        eq(supportWatch.id, z.uuid().parse(id)),
        eq(supportWatch.memberId, owner),
        eq(supportWatch.organizationId, org),
      ),
    )
    .for("update");
  if (!row) throw new Error("پایش در دسترس نیست.");
  return row;
}
function allowed(p: WatchChange, w: typeof supportWatch.$inferSelect | undefined, now: Date) {
  if (p.action === "create") return !w;
  if (
    !w ||
    w.insCode !== p.code ||
    w.controlVersion !== p.control ||
    w.lifecycle === "expired" ||
    w.lifecycle === "archived" ||
    (w.validUntil && w.validUntil < tehranDate(now))
  )
    return false;
  return p.action === "resume" ? w.lifecycle === "paused" : p.action !== "pause" || w.lifecycle === "active";
}
export async function proposeWatch(
  ctx: WorkspaceCtx,
  input: Pick<WatchChange, "action" | "target" | "rule" | "until" | "reason"> & { code?: string },
  now = new Date(),
) {
  return ctx.db.transaction(async (db) => {
    const owner = (await writer({ ...ctx, db })).id;
    const old = input.target ? await target(db, ctx.organizationId, owner, input.target) : undefined;
    const code = input.code ?? old?.insCode;
    if (!code) throw new Error("نماد مشخص نیست.");
    const [info] = await db.select().from(instrument).where(eq(instrument.insCode, code));
    if (!info || !["tse", "ifb"].includes(info.market)) throw new Error("نماد بورسی معتبر نیست.");
    const replaces = ["create", "replace"].includes(input.action);
    if (replaces !== !!input.rule || (!replaces && input.until)) throw new Error("عملیات با قانون سازگار نیست.");
    const p: WatchChange = {
      ...input,
      reason: z.string().trim().max(300).parse(input.reason),
      symbol: info.symbol,
      code,
      control: old?.controlVersion,
      rule: input.rule ? watchRule.parse(input.rule) : undefined,
    };
    if (!allowed(p, old, now) || (p.until && z.iso.date().parse(p.until) < startDay(now)))
      throw new Error("وضعیت یا اعتبار سناریو را بازبینی کنید.");
    const summary = describe(p, old);
    const [row] = await db
      .insert(watchProposal)
      .values({
        organizationId: ctx.organizationId,
        memberId: owner,
        payload: p,
        summary,
        createdAt: now,
        expiresAt: new Date(+now + 86400000),
      })
      .returning();
    return {
      watchProposalId: row.id,
      summary,
      expiresAt: row.expiresAt.toISOString(),
      status: "pending",
      link: "/technical",
    };
  });
}
export async function pendingWatches(ctx: WorkspaceCtx, now = new Date()) {
  if (!ctx.userId) return [];
  return ctx.db
    .select({ id: watchProposal.id, summary: watchProposal.summary, expiresAt: watchProposal.expiresAt })
    .from(watchProposal)
    .innerJoin(member, eq(member.id, watchProposal.memberId))
    .where(
      and(
        eq(member.userId, ctx.userId),
        eq(member.organizationId, ctx.organizationId),
        eq(watchProposal.organizationId, ctx.organizationId),
        eq(watchProposal.status, "pending"),
        gt(watchProposal.expiresAt, now),
      ),
    )
    .orderBy(desc(watchProposal.createdAt));
}
export async function createVersion(db: Db, values: typeof supportWatch.$inferInsert) {
  const [created] = await db.insert(supportWatch).values(values).returning();
  await db
    .insert(watchJournal)
    .values({
      watchId: created.id,
      revision: 1,
      author: "member",
      body: created.rule.thesis || "ثبت سناریو",
      evidence: created.changeNote,
    });
  return created;
}
export async function decideWatch(ctx: WorkspaceCtx, id: string, decision: "approve" | "reject", now = new Date()) {
  z.enum(["approve", "reject"]).parse(decision);
  return ctx.db.transaction(async (db) => {
    const owner = (await writer({ ...ctx, db })).id;
    const [row] = await db
      .select()
      .from(watchProposal)
      .where(
        and(
          eq(watchProposal.id, z.uuid().parse(id)),
          eq(watchProposal.organizationId, ctx.organizationId),
          eq(watchProposal.memberId, owner),
        ),
      )
      .for("update");
    if (!row || row.status !== "pending") return "unavailable";
    const finish = async (status: string, appliedWatch?: string) => {
      await db.update(watchProposal).set({ status, decidedAt: now, appliedWatch }).where(eq(watchProposal.id, row.id));
      return status;
    };
    if (row.expiresAt <= now) return finish("expired");
    if (decision === "reject") return finish("rejected");
    const p = row.payload;
    const old = p.target ? await target(db, ctx.organizationId, owner, p.target) : undefined;
    if (!allowed(p, old, now) || (p.until && p.until < startDay(now))) return finish("stale");
    let latest = null;
    const rule = p.rule && watchRule.parse(p.rule);
    if (rule?.basis === "adjusted-close") {
      const [sync] = await db.select().from(marketBarSync).where(eq(marketBarSync.insCode, p.code)).for("share");
      if (
        !sync?.complete ||
        sync.lastDay !== rule.anchorDay ||
        sync.lastDay! < tehranDate(new Date(+now - 5 * 86400000))
      )
        return finish("stale");
      latest = evaluateAdjusted(
        rule,
        adjustedSessions((await revisions(db, p.code)).map((r) => r.data).filter((b) => b.final)),
        null,
      )?.latest;
      if (!latest || latest.date !== rule.anchorDay) return finish("stale");
    }
    if (old) {
      const lifecycle = p.action === "pause" ? "paused" : p.action === "resume" ? "active" : "archived";
      await db
        .update(supportWatch)
        .set({
          lifecycle,
          controlVersion: old.controlVersion + 1,
          ...(p.action === "resume" ? { suspended: true, issue: "در انتظار بازبینی در نوبت بعد" } : {}),
        })
        .where(eq(supportWatch.id, old.id));
      if (lifecycle === "archived") await cancelQueued(db, [old.id]);
    }
    if (!rule) return finish("applied", old!.id);
    const created = await createVersion(db, {
      organizationId: ctx.organizationId,
      memberId: owner,
      insCode: p.code,
      rule,
      latest,
      start: startDay(now),
      validUntil: p.until,
      changeNote: p.reason || names[p.action],
      ...(old ? { family: old.family, revision: old.revision + 1 } : {}),
    });
    return finish("applied", created.id);
  });
}
export const decisionLabels: Record<string, string> = {
  applied: "تغییر پایش ثبت شد.",
  rejected: "پیشنهاد رد شد.",
  expired: "مهلت پیشنهاد تمام شده.",
  unavailable: "پیشنهاد قبلاً بررسی شده یا در دسترس نیست.",
  stale: "داده یا وضعیت تغییر کرده است. پیشنهاد تازه بسازید.",
};
