// Throwaway PGlite Postgres server for isolated verify-stock runs.
// Usage: pnpm tsx .agents/skills/verify-stock/scripts/verify-db.ts --port <port> --data-dir <dir>
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

function arg(flag: string, fallback?: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required argument: ${flag}`);
}

async function main() {
  const port = Number(arg("--port", "5499"));
  const dataDir = resolve(arg("--data-dir"));
  mkdirSync(dataDir, { recursive: true });

  const pg = await PGlite.create(dataDir);
  await migrate(drizzle(pg), { migrationsFolder: resolve("drizzle") });
  const server = new PGLiteSocketServer({ db: pg, port, host: "127.0.0.1", maxConnections: 20 });
  await server.start();

  const shutdown = async () => {
    try {
      await server.stop();
      await pg.close();
    } catch {
      // ignore shutdown errors
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  console.log(`[verify-db] READY postgres://postgres:postgres@127.0.0.1:${port}/postgres`);
}

main().catch((error) => {
  console.error("[verify-db] FATAL:", error);
  process.exit(1);
});
