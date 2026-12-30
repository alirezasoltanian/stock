import { and, eq } from "drizzle-orm";
import { Input } from "@/components/ui/input";
import { pendingWatches } from "@/lib/technical/proposals";
import { ProposalReview } from "./proposal-review";
import { changeLifecycle, saveOpinion } from "@/app/(app)/technical/actions";
import { Button } from "@/components/ui/button";
import { supportSchedule } from "@/lib/technical/schedule";
import { baleLink, supportRun } from "@/db/schema";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { roleCan } from "@/lib/auth/permissions";
import { readWatches } from "@/lib/technical/watch-service";
import { summary } from "@/lib/technical/support";
import { WatchForm } from "./energy";

const time = (d?: Date | null) => d?.toLocaleString("fa-IR", { timeZone: "Asia/Tehran" }) ?? "—";
const labels: Record<string, string> = {
  queued: "در صف بله",
  sending: "در حال ارسال",
  unknown: "نتیجه نامعلوم، برای جلوگیری از تکرار بازفرستاده نمی‌شود",
  failed: "ارسال ناموفق پس از پنج تلاش",
  unlinked: "بدون دسترسی به بله",
  web: "فقط در وب",
  superseded: "منسوخ",
  cancelled: "لغو شد",
  sent: "ارسال شد",
};
export async function WatchPanel() {
  const { ctx, user, workspace } = await workspaceCtx();
  const [items, pending] = await Promise.all([readWatches(ctx), pendingWatches(ctx)]);
  const [worker] = await ctx.db.select().from(supportRun).where(eq(supportRun.code, "worker"));
  const now = new Date();
  const { next } = supportSchedule(now);
  const [link] = await ctx.db
    .select({ id: baleLink.id })
    .from(baleLink)
    .where(and(eq(baleLink.organizationId, ctx.organizationId), eq(baleLink.userId, user.id)));
  const edit = roleCan(workspace.role, { portfolio: ["write"] });
  return (
    <section className="space-y-4 rounded-xl border p-4 text-sm leading-7">
      <h2 className="font-bold">پایش‌های شخصی و سناریوها</h2>
      <p>
        زمان‌بند {worker?.completed ? (+now - +worker.completed > 600000 ? "با تأخیر" : "فعال") : "هنوز اجرا نشده"} ·
        آخرین فعالیت {time(worker?.completed)} · نوبت بعد به وقت تهران {time(next)}
      </p>
      {(!link || !process.env.BALE_BOT_TOKEN?.trim()) && (
        <p>ارسال بله در دسترس نیست. رویدادها در این صفحه ثبت می‌شوند.</p>
      )}
      <p>
        پایش روزانه بر اساس کندل نهایی است. لمس لحظه‌ای را گزارش نمی‌کند. گیرندهٔ اعلان شما هستید
        {link && process.env.BALE_BOT_TOKEN?.trim() ? "، در وب و بلهٔ متصل." : "، در همین صفحه."}
      </p>
      {pending.map((p) => (
        <article key={p.id} className="space-y-2 rounded-xl border p-3">
          <strong>در انتظار تأیید تا {time(p.expiresAt)}</strong>
          <p className="whitespace-pre-line break-words">{p.summary}</p>
          {edit && <ProposalReview id={p.id} />}
        </article>
      ))}
      {items.map((item) => (
        <article key={item.id} className="space-y-1 rounded-xl bg-muted/50 p-3">
          <strong>
            {item.symbol} · {item.rule.basis === "adjusted-close" ? "تعدیل‌شده" : "خام"} ·{" "}
            {item.rule.supports.length > 0 &&
              (item.latest?.levels ?? item.rule.supports).join(" / ") + " ریال · " + item.rule.percent + "٪"}
            {item.rule.trigger &&
              " · شکست " +
                item.rule.trigger.level +
                " · فاصله " +
                item.rule.trigger.distance.value +
                (item.rule.trigger.distance.unit === "rial" ? " ریال" : "٪")}
          </strong>
          {item.rule.anchorDay && (
            <p>
              سطح‌های مبنا در {item.rule.anchorDay} · {item.rule.supports.join(" / ")} ریال
            </p>
          )}
          <p>
            شناسه {item.family.slice(0, 8)} · نسخهٔ {item.revision} · {item.changeNote} ·{" "}
            {{ active: "فعال", paused: "متوقف", archived: "بایگانی", expired: "منقضی" }[item.lifecycle]} · از{" "}
            {item.start} {item.validUntil && " تا " + item.validUntil}
          </p>
          <p>{item.rule.thesis}</p>
          {item.rule.margins && <p>فاصله‌ها به درصد به ترتیب سطح‌ها · {item.rule.margins.join(" / ")}</p>}
          <p className="whitespace-pre-line">
            {item.latest ? summary(item.latest, item.rule) : "در انتظار اولین بررسی"}
          </p>
          {item.issue && <p>{item.issue}</p>}
          <p>
            آخرین تلاش {time(item.checkedAt)} · آخرین بررسی موفق {time(item.succeededAt)}
            {item.retryAt && " · بررسی مجدد یا پایان مهلت اجرا " + time(item.retryAt)}
          </p>
          {item.suspended ? (
            <p>تحویل هشدار تا اعتبارسنجی مجدد متوقف است.</p>
          ) : (
            item.latest && !item.latest.changes.length && <p>در آخرین جلسه ورود تازه یا شکست ثبت نشد.</p>
          )}
          <details>
            <summary>دفتر تحلیل و دلیل وضعیت</summary>
            <p className="whitespace-pre-line">{item.explanation}</p>
            {item.journal.map((n) => (
              <div className="border-t py-2" key={n.id}>
                <strong>
                  نسخهٔ {n.revision} · {n.author === "member" ? "نظر عضو" : "تحلیل مدل"} · {time(n.createdAt)}{" "}
                  {n.superseded && "· مربوط به رویداد منسوخ"}
                </strong>
                <p className="whitespace-pre-line">{n.body}</p>
                <p className="text-muted-foreground whitespace-pre-line">{n.evidence}</p>
              </div>
            ))}
            {edit && (
              <form action={saveOpinion} className="space-y-2">
                <input type="hidden" name="watch" value={item.id} />
                <label htmlFor={"opinion-" + item.id}>نظر یا تغییر تحلیل</label>
                <Input id={"opinion-" + item.id} name="opinion" required maxLength={800} pattern={".*\\S.*"} />
                <label htmlFor={"evidence-" + item.id}>شواهد</label>
                <Input id={"evidence-" + item.id} name="evidence" maxLength={800} />
                <Button type="submit" variant="outline">
                  ثبت نسخهٔ جدید تحلیل
                </Button>
              </form>
            )}
          </details>
          {item.events.map((e) => (
            <p className="border-t py-1" key={e.id}>
              {e.message} · نسخهٔ {e.revision} · {labels[e.status]} · {e.attempts} تلاش{" "}
              {e.analysisDue && " · تحلیل در انتظار پردازش"}
              {!e.analysisDue &&
                e.analysisAttempts >= 3 &&
                e.status !== "superseded" &&
                !item.journal.some((n) => n.eventId === e.id) &&
                " · تحلیل مدل ناموفق"}
              {e.receipt && " · رسید " + e.receipt}
              {e.sent && " · " + time(e.sent)}
              {e.due && e.status === "queued" && " · موعد " + time(e.due)}
            </p>
          ))}
          {edit && (item.lifecycle === "active" || item.lifecycle === "paused") && (
            <form action={changeLifecycle} className="flex gap-2">
              <input type="hidden" name="watch" value={item.id} />
              <Button
                variant="outline"
                type="submit"
                name="action"
                value={item.lifecycle === "paused" ? "resume" : "pause"}
              >
                {item.lifecycle === "paused" ? "ادامه و بازپخش نوبت‌های گذشته" : "توقف پایش"}
              </Button>
              <Button variant="outline" type="submit" name="action" value="archive">
                بایگانی
              </Button>
            </form>
          )}
        </article>
      ))}
      {edit && (
        <WatchForm
          options={items
            .filter((i) => i.lifecycle === "active" || i.lifecycle === "paused")
            .map((i) => ({ id: i.id, symbol: i.symbol, description: i.family.slice(0, 8) + " · " + i.revision }))}
        />
      )}
    </section>
  );
}
export function WatchPanelSkeleton() {
  return <p>در حال دریافت پایش‌ها…</p>;
}
