// Long-running process: background jobs, schedules, and Bale + Telegram bots via long polling (ADR 0007).
import { PgBoss } from "pg-boss";

import { db } from "@/db";
import { startBalePolling } from "@/lib/bale/bot";
import { createBaleClient, type BaleClient } from "@/lib/bale/client";
import { liveSources } from "@/lib/market/sources";
import { startTelegramPolling } from "@/lib/telegram/bot";
import { createTelegramClient } from "@/lib/telegram/client";

import { jobs } from "./jobs";

const TIMEZONE = "Asia/Tehran";

function safeProxyLabel(proxyUrl?: string): string | undefined {
  if (!proxyUrl) return undefined;
  try {
    const parsed = new URL(proxyUrl);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return undefined;
  }
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured.");

  const boss = new PgBoss({ connectionString, schema: "pgboss" });
  boss.on("error", (error) => console.error("[worker] pg-boss error", error));
  await boss.start();

  for (const job of jobs) {
    await boss.createQueue(job.name);
    await boss.work(job.name, job.handler);
    if (job.cron) await boss.schedule(job.name, job.cron, null, { tz: TIMEZONE });
  }
  await boss.send("technical.support-close");
  console.log(`[worker] started with ${jobs.length} job(s)`);

  const botAbort = new AbortController();
  const baleToken = process.env.BALE_BOT_TOKEN?.trim();
  let bale: BaleClient | undefined;
  let baleLoop: Promise<void> | null = null;
  if (baleToken) {
    bale = createBaleClient(baleToken);
    baleLoop = startBalePolling({ db, bale, sources: liveSources, appBaseUrl: process.env.BETTER_AUTH_URL }, botAbort.signal);
  } else {
    console.log("[bale] BALE_BOT_TOKEN not set; skipping Bale bot polling");
  }

  const telegramToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const telegramProxyUrl = process.env.TELEGRAM_PROXY_URL?.trim() || undefined;
  let telegramLoop: Promise<void> | null = null;
  if (telegramToken) {
    try {
      const telegram = createTelegramClient(telegramToken, { proxyUrl: telegramProxyUrl });
      telegramLoop = startTelegramPolling(
        { db, telegram, bale, sources: liveSources, appBaseUrl: process.env.BETTER_AUTH_URL },
        botAbort.signal,
        { proxyLabel: safeProxyLabel(telegramProxyUrl) },
      );
    } catch (error) {
      console.error("[telegram] failed to initialize client (Bale unaffected):", (error as Error).message);
    }
  } else {
    console.log("[telegram] TELEGRAM_BOT_TOKEN not set; skipping Telegram inbox polling");
  }

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal}, stopping`);
    botAbort.abort();
    await Promise.allSettled([
      boss.stop({ graceful: true, timeout: 20_000 }),
      baleLoop ?? Promise.resolve(),
      telegramLoop ?? Promise.resolve(),
    ]);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error) => {
  console.error("[worker] failed to start", error);
  process.exit(1);
});
