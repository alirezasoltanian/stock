import { PgBoss } from "pg-boss";

const globalForBoss = globalThis as unknown as {
  stockPgBoss?: Promise<PgBoss>;
};

let boss: Promise<PgBoss> | null = globalForBoss.stockPgBoss ?? null;

/** A send-only pg-boss client for the web process; the worker does maintenance and scheduling. */
function client() {
  if (!boss) {
    const pending = (async () => {
      const instance = new PgBoss({
        connectionString: process.env.DATABASE_URL!,
        schema: "pgboss",
        supervise: false,
        schedule: false,
      });
      instance.on("error", (error) => console.error("[jobs] pg-boss error", error));
      return instance.start();
    })().catch((error) => {
      if (boss === pending) boss = null;
      if (globalForBoss.stockPgBoss === pending) globalForBoss.stockPgBoss = undefined;
      throw error;
    });
    boss = pending;
    if (process.env.NODE_ENV !== "production") {
      globalForBoss.stockPgBoss = pending;
    }
  }
  return boss;
}

export async function sendJob(name: string, data: object) {
  try {
    return await (await client()).send(name, data);
  } catch (error) {
    // Jobs here are catch-up work; a failure must not fail the user's action.
    console.error(`[jobs] could not send ${name}`, error);
    return null;
  }
}
