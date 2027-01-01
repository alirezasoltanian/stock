import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is not configured.");
}

// The local throwaway database (pnpm dev:db) only handles one connection at a time.
const max = Number(process.env.DATABASE_POOL_MAX ?? 10);

const globalForDb = globalThis as unknown as {
  stockPostgresClient?: ReturnType<typeof postgres>;
};

const useSessionTimeouts = max > 1 && process.env.DATABASE_DISABLE_SESSION_TIMEOUTS !== "true";

const client =
  globalForDb.stockPostgresClient ??
  postgres(databaseUrl, {
    prepare: false,
    max,
    connect_timeout: 10,
    idle_timeout: 20,
    max_lifetime: 60 * 30,
    ...(useSessionTimeouts
      ? {
          connection: {
            statement_timeout: 30_000,
            lock_timeout: 5_000,
            idle_in_transaction_session_timeout: 30_000,
          },
        }
      : {}),
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.stockPostgresClient = client;
}

export const db = drizzle(client, { schema });
