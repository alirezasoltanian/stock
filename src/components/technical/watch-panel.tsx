import { and, eq } from "drizzle-orm";
import { removeWatch } from "@/app/(app)/technical/actions";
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
  const items = await readWatches(ctx);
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
      <h2 className="font-bold">پایش‌های شخصی حمایت</h2>
      <p>
        زمان‌بند {worker?.completed ? (+now - +worker.completed > 600000 ? "با تأخیر" : "فعال") : "هنوز اجرا نشده"} ·
        آخرین فعالیت {time(worker?.completed)} · نوبت بعد به وقت تهران {time(next)}
      </p>
      {(!link || !process.env.BALE_BOT_TOKEN?.trim()) && (
        <p>ارسال بله در دسترس نیست. رویدادها در این صفحه ثبت می‌شوند.</p>
      )}
      {items.map((item) => (
        <article key={item.id} className="space-y-1 rounded-xl bg-muted/50 p-3">
          <strong>
            {item.symbol} · {item.rule.basis === "adjusted-close" ? "تعدیل‌شده" : "خام"} ·{" "}
            {(item.latest?.levels ?? item.rule.supports).join(" / ")} ریال · {item.rule.percent}٪
          </strong>
          {item.rule.anchorDay && (
            <p>
              سطح‌های مبنا در {item.rule.anchorDay} · {item.rule.supports.join(" / ")} ریال
            </p>
          )}
          <p>{item.rule.thesis}</p>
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
          {item.events.map((e) => (
            <p className="border-t py-1" key={e.id}>
              {e.message} · نسخهٔ {e.revision} · {labels[e.status]} · {e.attempts} تلاش{" "}
              {e.receipt && " · رسید " + e.receipt}
              {e.sent && " · " + time(e.sent)}
              {e.due && e.status === "queued" && " · موعد " + time(e.due)}
            </p>
          ))}
          {edit && (
            <form action={removeWatch}>
              <input type="hidden" name="watch" value={item.id} />
              <Button variant="outline" type="submit">
                حذف پایش و سابقهٔ {item.symbol}
              </Button>
            </form>
          )}
        </article>
      ))}
      {edit && <WatchForm />}
    </section>
  );
}
export function WatchPanelSkeleton() {
  return <p>در حال دریافت پایش‌ها…</p>;
}
