// A throwaway Postgres for trying the app locally without touching the real database.
// Data lives in .data/dev-pglite; delete the folder to start over.
import { mkdirSync } from "node:fs";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const PORT = Number(process.env.DEV_DB_PORT ?? 5433);

async function main() {
  mkdirSync("./.data", { recursive: true });
  const pg = await PGlite.create("./.data/dev-pglite");
  await migrate(drizzle(pg), { migrationsFolder: "drizzle" });
  const server = new PGLiteSocketServer({ db: pg, port: PORT, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  console.log(`[dev-db] postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
