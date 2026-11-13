import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is not configured.");
}

// The local throwaway database (pnpm dev:db) only handles one connection at a time.
const max = Number(process.env.DATABASE_POOL_MAX ?? 10);

const client = postgres(databaseUrl, { prepare: false, max });

export const db = drizzle(client, { schema });
