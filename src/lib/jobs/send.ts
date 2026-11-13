import { PgBoss } from "pg-boss";

let boss: Promise<PgBoss> | null = null;

/** A send-only pg-boss client for the web process; the worker does maintenance and scheduling. */
function client() {
  boss ??= (async () => {
    const instance = new PgBoss({
      connectionString: process.env.DATABASE_URL!,
      schema: "pgboss",
      supervise: false,
      schedule: false,
    });
    instance.on("error", (error) => console.error("[jobs] pg-boss error", error));
    return instance.start();
  })();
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
