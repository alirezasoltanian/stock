import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, sql } from "drizzle-orm";
import { marketBar, marketBarSync } from "@/db/schema";
import type { Db } from "@/db/types";
import { tehranDate } from "@/lib/dates";
import { barSources } from "./sources";
import { parseBars, reconcile, factors, adjustedBars, type MarketBar } from "./technical-bars";

export function revisions(db: Db, code: string) {
  return db
    .selectDistinctOn([marketBar.day])
    .from(marketBar)
    .where(and(eq(marketBar.insCode, code), eq(marketBar.timeframe, "1D")))
    .orderBy(marketBar.day, desc(marketBar.revision));
}

export async function syncBars(db: Db, code: string, now = new Date(), source = barSources) {
  if (!/^\d+$/.test(code)) throw new Error("Invalid instrument");
  const started = { checkedAt: now, complete: false, issue: "در حال دریافت داده" };
  const [job] = await db
    .insert(marketBarSync)
    .values({ insCode: code, ...started })
    .onConflictDoUpdate({
      target: marketBarSync.insCode,
      set: started,
      setWhere: sql`${marketBarSync.complete} or ${marketBarSync.issue} is distinct from ${started.issue} or ${marketBarSync.checkedAt} < ${new Date(+now - 120000).toISOString()}::timestamptz`,
    })
    .returning();
  if (!job) throw new Error("Sync in progress");
  const current = and(eq(marketBarSync.insCode, code), eq(marketBarSync.checkedAt, now));
  try {
    const raw = parseBars(await source.history(code), now);
    if (!raw.length) throw new Error("No trades");
    const previous = await revisions(db, code);
    const dates = new Set(raw.map((b) => b.date));
    if (previous.some((p) => p.data.final && !dates.has(p.day))) throw new Error("Incomplete history");
    const hasGap = raw.some((b, i) => i > 0 && b.final && b.yesterday !== raw[i - 1].price);
    const events = hasGap ? factors(...(await Promise.all([source.dividends(code), source.capital(code)]))) : [];
    const bars = reconcile(raw, events);
    const old = new Map(previous.map((p) => [p.day, p]));
    const changes = bars.flatMap((data) => {
      const prior = old.get(data.date);
      if (prior && isDeepStrictEqual(prior.data, data)) return [];
      return [{ insCode: code, day: data.date, revision: (prior?.revision ?? 0) + 1, fetchedAt: now, data }];
    });
    // Committed chunks survive interruption. Only a completed pass may feed a watch.
    for (let i = 0; i < changes.length; i += 250) await db.insert(marketBar).values(changes.slice(i, i + 250));
    const final = bars.filter((b) => b.final);
    const lastDay = final.at(-1)?.date ?? null;
    const issue =
      lastDay !== tehranDate(now)
        ? "آخرین جلسه هنوز در دسترس نیست یا نماد متوقف است"
        : final.some((b) => b.quality === "gap")
          ? "شکاف بدون ضریب معتبر در سابقه"
          : null;
    const [done] = await db.update(marketBarSync).set({ complete: true, lastDay, issue, evaluationPending:true }).where(current).returning();
    if (!done) throw new Error("Superseded sync");
    return final;
  } catch (error) {
    await db.update(marketBarSync).set({ issue: "دریافت یا اعتبارسنجی تاریخچه ناموفق بود" }).where(current);
    throw error;
  }
}

export function verifiedTail(rows: MarketBar[]) {
  const tail = rows.slice(rows.findLastIndex((b) => b.quality !== "valid") + 1);
  if (tail.length < 21) throw new Error("برای تعدیل، ۲۱ جلسهٔ پیوسته و تأییدشده لازم است.");
  return adjustedBars(tail);
}
