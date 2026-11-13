import fc from "fast-check";

// FC_RUNS=5000 pnpm test for a deeper property run.
fc.configureGlobal({ numRuns: Number(process.env.FC_RUNS ?? 200) });
