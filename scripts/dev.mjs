import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (args.some((arg) => arg.startsWith("-H") || arg === "--hostname" || arg.startsWith("--hostname="))) {
  throw new Error("The local development server must bind to 127.0.0.1.");
}

const next = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const child = spawn(process.execPath, [next, "dev", "--hostname", "127.0.0.1", ...args], {
  env: { ...process.env, STOCK_LOOPBACK_DEV: "true" },
  stdio: "inherit",
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
