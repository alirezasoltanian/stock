import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Job } from "pg-boss";
import { z } from "zod";

import { db } from "@/db";
import { channelItem, channelItemPick, ledgerEntry } from "@/db/schema";
import type { Db } from "@/db/types";
import { createBaleClient } from "@/lib/bale/client";
import { listWorkspaceBaleLinks } from "@/lib/bale/link";
import { checkCodalAlerts, sendDueJournalReminders } from "@/lib/bale/notifications";
import { expireChannelContent } from "@/lib/channels/retention";
import { checkSignalTargetsAndStops } from "@/lib/channels/service";
import { formatNumberFa } from "@/lib/format";
import { backfillHistory, ensureInstrument, ensureUsdtHistory, refreshQuotes, syncIndex, syncUsdt } from "@/lib/market/service";
import { liveSources } from "@/lib/market/sources";
import { expireProposals } from "@/lib/proposals/service";
import { dispatchWatches, scanWatches } from "@/lib/technical/watch-service";
import { reviewEvents } from "@/lib/technical/journal";
import { watchProposal } from "@/db/schema";
import { lte } from "drizzle-orm";

export type JobDefinition = {
  name: string;
  /** Cron expression, read in Tehran time. Omit for jobs that are only sent on demand. */
  cron?: string;
  handler: (jobs: Job<object>[]) => Promise<void>;
};

/** Every instrument tracked in any ledger, open channel signal, or active watchlist pick. */
async function trackedInstruments(database: Db) {
  const [ledgerRows, signalRows, pickRows] = await Promise.all([
    database.selectDistinct({ insCode: ledgerEntry.insCode }).from(ledgerEntry).where(isNotNull(ledgerEntry.insCode)),
    database
      .selectDistinct({ insCode: channelItem.primaryInsCode })
      .from(channelItem)
      .where(
        and(
          isNotNull(channelItem.primaryInsCode),
          eq(channelItem.outcomeStatus, "open"),
          inArray(channelItem.kind, ["signal_buy", "signal_sell"]),
        ),
      ),
    database
      .selectDistinct({ insCode: channelItemPick.insCode })
      .from(channelItemPick)
      .where(and(isNotNull(channelItemPick.insCode), eq(channelItemPick.active, true))),
  ]);

  return [
    ...new Set([
      ...ledgerRows.map((row) => row.insCode!),
      ...signalRows.map((row) => row.insCode!),
      ...pickRows.map((row) => row.insCode!),
    ]),
  ];
}

export const backfillJobData = z.object({ insCode: z.string(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export const jobs: JobDefinition[] = [
  {
    name:"technical.evaluate-bars",cron:"* * * * *",
    handler:async()=>scanWatches(db,undefined,new Date(),Boolean(process.env.BALE_BOT_TOKEN?.trim()),false,true),
  },
  {
    name:"technical.review-events",cron:"*/2 * * * *",
    handler:async()=>{
      await db.update(watchProposal).set({status:"expired",decidedAt:new Date()}).where(and(eq(watchProposal.status,"pending"),lte(watchProposal.expiresAt,new Date())));
      await reviewEvents(db);
    },
  },
  {
    name: "technical.support-close",
    cron: "1-59/2 * * * *",
    handler: async () => scanWatches(db, undefined, new Date(), Boolean(process.env.BALE_BOT_TOKEN?.trim()), true),
  },
  {
    name: "technical.support-notify",
    cron: "*/2 * * * *",
    handler: async () => {
      const token = process.env.BALE_BOT_TOKEN?.trim();
      if (token) await dispatchWatches(db, createBaleClient(token));
    },
  },
  {
    name: "system.heartbeat",
    cron: "*/10 * * * *",
    handler: async () => {
      console.log(`[worker] heartbeat ${new Date().toISOString()}`);
    },
  },
  {
    // The market closes at 12:30 Tehran time, Saturday to Wednesday. The 18:00 run catches late corrections.
    name: "market.daily-close",
    cron: "0 13,18 * * 6,0,1,2,3",
    handler: async () => {
      const insCodes = await trackedInstruments(db);
      for (const insCode of insCodes) await ensureInstrument(db, liveSources, insCode);
      const quotes = await refreshQuotes(db, liveSources, insCodes);
      const days = await syncIndex(db, liveSources);
      console.log(`[worker] daily close: ${quotes.length}/${insCodes.length} quotes, ${days} index days`);
    },
  },
  {
    name: "market.usdt-daily",
    cron: "0 13,21 * * *",
    handler: async () => {
      const rate = await syncUsdt(db, liveSources);
      const [earliest] = await db
        .select({ occurredOn: ledgerEntry.occurredOn })
        .from(ledgerEntry)
        .orderBy(asc(ledgerEntry.occurredOn))
        .limit(1);
      const backfilled = earliest ? await ensureUsdtHistory(db, liveSources, earliest.occurredOn) : 0;
      console.log(`[worker] usdt ${rate} rial${backfilled > 0 ? `, backfilled ${backfilled} days` : ""}`);
    },
  },
  {
    name: "proposals.expire",
    cron: "*/15 * * * *",
    handler: async () => {
      const expired = await expireProposals(db);
      if (expired > 0) console.log(`[worker] expired ${expired} proposal(s)`);
    },
  },
  {
    // Sent when an opening balance is recorded with a past date.
    name: "market.backfill",
    handler: async (batch) => {
      for (const job of batch) {
        const { insCode, from } = backfillJobData.parse(job.data);
        await ensureInstrument(db, liveSources, insCode);
        const days = await backfillHistory(db, liveSources, insCode, from);
        console.log(`[worker] backfilled ${days} days for ${insCode} from ${from}`);
      }
    },
  },
  {
    name: "bale.journal-reminders",
    cron: "30 8 * * *",
    handler: async () => {
      const token = process.env.BALE_BOT_TOKEN?.trim();
      if (!token) return;
      const bale = createBaleClient(token);
      const sent = await sendDueJournalReminders(db, bale, { appBaseUrl: process.env.BETTER_AUTH_URL });
      if (sent > 0) console.log(`[worker] sent ${sent} journal reminder(s) to Bale`);
    },
  },
  {
    name: "bale.codal-alerts",
    cron: "*/20 8-19 * * 6,0,1,2,3",
    handler: async () => {
      const token = process.env.BALE_BOT_TOKEN?.trim();
      if (!token) return;
      const bale = createBaleClient(token);
      const alerted = await checkCodalAlerts(db, bale);
      if (alerted > 0) console.log(`[worker] sent ${alerted} Codal alert(s) to Bale`);
    },
  },
  {
    name: "channels.expire-content",
    cron: "30 3 * * *",
    handler: async () => expireChannelContent(db),
  },
  {
    name: "channels.check-signals",
    cron: "15 13,18 * * 6,0,1,2,3",
    handler: async () => {
      const triggered = await checkSignalTargetsAndStops(db, liveSources);
      if (triggered.length === 0) return;
      const token = process.env.BALE_BOT_TOKEN?.trim();
      if (!token) return;
      const bale = createBaleClient(token);
      const linksByOrg = new Map<string, Awaited<ReturnType<typeof listWorkspaceBaleLinks>>>();
      for (const item of triggered) {
        let links = linksByOrg.get(item.organizationId);
        if (!links) {
          links = await listWorkspaceBaleLinks(db, item.organizationId);
          linksByOrg.set(item.organizationId, links);
        }
        const label = item.hit === "hit_target" ? "🎯 رسیدن به تارگت" : "🛑 برخورد به حد ضرر";
        const text = `${label} — ${item.symbol}\nمنبع سیگنال: ${item.sourceName}\nقیمت پایانی: ${formatNumberFa(item.priceRial)} ریال`;
        for (const link of links) await bale.sendMessage({ chatId: link.baleChatId, text });
      }
      console.log(`[worker] updated ${triggered.length} channel signal outcome(s)`);
    },
  },
];
