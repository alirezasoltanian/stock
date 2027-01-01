import { and, eq, inArray, isNull, lte } from "drizzle-orm";

import { baleLink, baleReminderSent, codalAlert, decisionJournal, instrument } from "@/db/schema";
import type { Db } from "@/db/types";
import { isoToJalali, tehranDate, toLatinDigits } from "@/lib/dates";
import { ACTION_LABELS } from "@/lib/journal/metrics";
import { replay } from "@/lib/ledger/engine";
import { fetchCodalLetters, reportButtons, type CodalLetter } from "@/lib/market/codal";
import { normalizeFa } from "@/lib/market/tsetmc-parse";
import { listAccounts, loadEvents } from "@/lib/portfolio/service";

import type { BaleClient } from "./client";

/** Sends Bale reminders for unreviewed journal decisions whose reviewOn <= today (at most once per day). */
export async function sendDueJournalReminders(
  db: Db,
  bale: BaleClient,
  options?: { now?: Date; appBaseUrl?: string },
): Promise<number> {
  const todayIso = tehranDate(options?.now ?? new Date());
  const links = await db.select().from(baleLink);
  if (links.length === 0) return 0;

  const orgIds = [...new Set(links.map((l) => l.organizationId))];
  const due = await db
    .select()
    .from(decisionJournal)
    .where(
      and(
        inArray(decisionJournal.organizationId, orgIds),
        isNull(decisionJournal.reviewedAt),
        lte(decisionJournal.reviewOn, todayIso),
      ),
    )
    .limit(200);
  if (due.length === 0) return 0;

  const alreadySent = await db
    .select({ decisionId: baleReminderSent.decisionId })
    .from(baleReminderSent)
    .where(and(eq(baleReminderSent.remindedOn, todayIso), inArray(baleReminderSent.decisionId, due.map((d) => d.id))));
  const sentSet = new Set(alreadySent.map((row) => row.decisionId));

  const base = options?.appBaseUrl?.replace(/\/+$/, "");
  let count = 0;

  for (const decision of due) {
    if (sentSet.has(decision.id)) continue;
    const targets = links.filter((l) => l.organizationId === decision.organizationId);
    if (targets.length === 0) continue;

    const text = [
      `📝 یادآوری بازبینی ژورنال تصمیم`,
      `نماد: ${decision.symbol} (${ACTION_LABELS[decision.action]})`,
      `تز اولیه: ${decision.thesis}`,
      `تاریخ تصمیم: ${isoToJalali(decision.decidedOn)}`,
      base ? `🔗 بازبینی در وب: ${base}/journal` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const [claimed] = await db
      .insert(baleReminderSent)
      .values({ organizationId: decision.organizationId, decisionId: decision.id, remindedOn: todayIso })
      .onConflictDoNothing()
      .returning({ decisionId: baleReminderSent.decisionId });
    if (!claimed) continue;

    for (const target of targets) {
      await bale.sendMessage({ chatId: target.baleChatId, text });
    }
    count++;
  }

  return count;
}

/** Checks Codal for new disclosures on currently held symbols and alerts linked Bale users. */
export async function checkCodalAlerts(
  db: Db,
  bale: BaleClient,
  fetchLetters: (symbol: string) => Promise<CodalLetter[]> = fetchCodalLetters,
  now = new Date(),
): Promise<number> {
  const links = await db.select().from(baleLink);
  if (links.length === 0) return 0;

  const todayJalali = isoToJalali(tehranDate(now));
  const orgIds = [...new Set(links.map((l) => l.organizationId))];
  let alerted = 0;

  for (const organizationId of orgIds) {
    const ctx = { db, organizationId, userId: null };
    const accounts = await listAccounts(ctx);
    const accountIds = accounts.map((a) => a.id);
    if (accountIds.length === 0) continue;

    const entries = await loadEvents(ctx, accountIds);
    const byAccount = new Map<string, typeof entries>();
    for (const entry of entries) byAccount.set(entry.accountId, [...(byAccount.get(entry.accountId) ?? []), entry]);
    const heldInsCodes = new Set<string>();
    for (const list of byAccount.values()) {
      const state = replay(list.map((e) => e.event));
      for (const [insCode, pos] of state.positions) {
        if (pos.quantity > 0n) heldInsCodes.add(insCode);
      }
    }
    if (heldInsCodes.size === 0) continue;

    const instruments = await db
      .select({ symbol: instrument.symbol })
      .from(instrument)
      .where(inArray(instrument.insCode, [...heldInsCodes]));
    const symbols = [...new Set(instruments.map((row) => normalizeFa(row.symbol)).filter(Boolean))];

    if (symbols.length === 0) continue;

    const existingRows = await db
      .select({ tracingNo: codalAlert.tracingNo, symbol: codalAlert.symbol })
      .from(codalAlert)
      .where(and(eq(codalAlert.organizationId, organizationId), inArray(codalAlert.symbol, symbols)));
    const seen = new Set(existingRows.map((row) => row.tracingNo));
    const bootstrappedSymbols = new Set(existingRows.map((row) => normalizeFa(row.symbol)));
    const targets = links.filter((l) => l.organizationId === organizationId);

    for (const symbol of symbols) {
      let letters: CodalLetter[];
      try {
        letters = await fetchLetters(symbol);
      } catch (error) {
        console.warn(`[codal] fetch failed for ${symbol}:`, (error as Error).message);
        continue;
      }
      const isBootstrap = !bootstrappedSymbols.has(symbol);
      for (const letter of letters.slice(0, 10)) {
        if (seen.has(letter.tracingNo)) continue;
        seen.add(letter.tracingNo);

        const [claimed] = await db
          .insert(codalAlert)
          .values({
            organizationId,
            symbol,
            tracingNo: letter.tracingNo,
            title: letter.title,
            publishDateTime: letter.publishDateTime,
            url: letter.url,
            notifiedAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: codalAlert.id });
        if (!claimed) continue;

        // On first run for a symbol, only notify letters published today so historical reports do not spam.
        const publishedToday = toLatinDigits(letter.publishDateTime).startsWith(todayJalali);
        if (isBootstrap && !publishedToday) continue;

        const text = [
          `📢 گزارش جدید کدال — ${symbol}`,
          letter.title,
          letter.publishDateTime ? `زمان انتشار: ${letter.publishDateTime}` : "",
          `کد پیگیری: ${letter.tracingNo}`,
        ]
          .filter(Boolean)
          .join("\n");

        for (const target of targets) {
          await bale.sendMessage({ chatId: target.baleChatId, text, replyMarkup: { inline_keyboard: [reportButtons(letter)] } });
        }
        alerted++;
      }
    }
  }

  return alerted;
}
