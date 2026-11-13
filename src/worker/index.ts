// Long-running process: background jobs and schedules now, the Bale bot from phase 3.
import { PgBoss } from "pg-boss";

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

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal}, stopping`);
    await boss.stop({ graceful: true, timeout: 20_000 });
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error) => {
  console.error("[worker] failed to start", error);
  process.exit(1);
});
