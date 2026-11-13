import type { Job } from "pg-boss";

export type JobDefinition = {
  name: string;
  /** Cron expression, read in Tehran time. Omit for jobs that are only sent on demand. */
  cron?: string;
  handler: (jobs: Job<object>[]) => Promise<void>;
};

export const jobs: JobDefinition[] = [
  {
    name: "system.heartbeat",
    cron: "*/10 * * * *",
    handler: async () => {
      console.log(`[worker] heartbeat ${new Date().toISOString()}`);
    },
  },
];
