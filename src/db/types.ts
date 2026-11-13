import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type * as schema from "./schema";

/** Any Drizzle Postgres database with this app's schema: the real one or an in-memory test one. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
