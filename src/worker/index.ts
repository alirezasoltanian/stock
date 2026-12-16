// Long-running process: background jobs, schedules, and the Bale bot via long polling (ADR 0007).
import { PgBoss } from "pg-boss";

import { db } from "@/db";
import { startBalePolling } from "@/lib/bale/bot";
import { createBaleClient } from "@/lib/bale/client";
import { liveSources } from "@/lib/market/sources";

import { jobs } from "./jobs";

const TIMEZONE = "Asia/Tehran";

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
  console.log(`[worker] started with ${jobs.length} job(s)`);

  const baleAbort = new AbortController();
  const baleToken = process.env.BALE_BOT_TOKEN?.trim();
  let baleLoop: Promise<void> | null = null;
  if (baleToken) {
    const bale = createBaleClient(baleToken);
    baleLoop = startBalePolling({ db, bale, sources: liveSources, appBaseUrl: process.env.BETTER_AUTH_URL }, baleAbort.signal);
  } else {
    console.log("[bale] BALE_BOT_TOKEN not set; skipping bot polling");
  }

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal}, stopping`);
    baleAbort.abort();
    await Promise.allSettled([boss.stop({ graceful: true, timeout: 20_000 }), baleLoop ?? Promise.resolve()]);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error) => {
  console.error("[worker] failed to start", error);
  process.exit(1);
});
