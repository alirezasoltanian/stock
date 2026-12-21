#!/usr/bin/env -S pnpm tsx
// Verification harness for "دستیار بورس" (stock).
// Manages an isolated PGlite DB, isolated Next.js dev server, and headless Chrome CDP session.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import { dirname, join, resolve } from "node:path";

import postgres from "postgres";

type RunState = {
  runId: string;
  startedAt: string;
  gitRev: string;
  appPort: number;
  dbPort: number;
  cdpPort: number;
  appUrl: string;
  dbUrl: string;
  cdpUrl: string;
  distDir: string;
  scratchDir: string;
  evidenceDir: string;
  username: string;
  password: string;
  pids: {
    supervisor?: number;
    db: number;
    app: number;
    chrome: number;
  };
  seed?: Record<string, unknown>;
};

const REPO_ROOT = process.cwd();

function parseFlags(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string, fallback?: string): string | undefined {
  const v = flags[key];
  if (typeof v === "string") return v;
  return fallback;
}

function scratchDirFor(runId: string): string {
  return join(os.tmpdir(), `verify-stock-run-${runId}`);
}

function defaultEvidenceDirFor(runId: string): string {
  return join(os.tmpdir(), "verify-stock-evidence", runId);
}

function stateFileFor(runId: string): string {
  return join(scratchDirFor(runId), "state.json");
}

function loadState(runId: string): RunState {
  const file = stateFileFor(runId);
  if (!existsSync(file)) {
    throw new Error(`No active verify-stock run found for run-id="${runId}" (missing ${file}). Run "launch" first.`);
  }
  return JSON.parse(readFileSync(file, "utf8")) as RunState;
}

function gitHead(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Could not allocate free port")));
        return;
      }
      const { port } = addr;
      server.close(() => resolvePort(port));
    });
  });
}

function isPidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killPidTree(pid: number): void {
  if (!pid || pid <= 0) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already dead
    }
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function waitFor<T>(label: string, timeoutMs: number, fn: () => Promise<T | null | false>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (err) {
      lastError = err;
    }
    await sleep(300);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${lastError ? `: ${String(lastError)}` : ""}`);
}

function findChromeBinary(): string {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          join(os.homedir(), "AppData\\Local\\Google\\Chrome\\Application\\chrome.exe"),
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Could not find Chrome or Edge binary. Set CHROME_PATH to your browser executable.");
}

// ---------- Minimal Chrome DevTools Protocol client (Node 24 native WebSocket) ----------

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message?: string } };
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      }
    });
  }

  static async connect(cdpUrl: string): Promise<CdpClient> {
    const res = await fetch(`${cdpUrl}/json/list`);
    if (!res.ok) throw new Error(`CDP /json/list failed (${res.status})`);
    const targets = (await res.json()) as Array<{ type: string; webSocketDebuggerUrl?: string; url?: string }>;
    const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!page?.webSocketDebuggerUrl) throw new Error("No CDP page target found");

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.addEventListener("open", () => resolveOpen(), { once: true });
      ws.addEventListener("error", (err) => rejectOpen(new Error(`CDP WebSocket error: ${String(err)}`)), { once: true });
    });
    const client = new CdpClient(ws);
    await client.send("Page.enable");
    await client.send("Runtime.enable");
    return client;
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolveMsg, rejectMsg) => {
      this.pending.set(id, { resolve: resolveMsg as (v: unknown) => void, reject: rejectMsg });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{ result?: { value?: T }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>(
      "Runtime.evaluate",
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "CDP evaluation failed");
    }
    return res.result?.value as T;
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function withCdp<T>(state: RunState, fn: (cdp: CdpClient) => Promise<T>): Promise<T> {
  const cdp = await CdpClient.connect(state.cdpUrl);
  try {
    return await fn(cdp);
  } finally {
    cdp.close();
  }
}

// ---------- Subcommands ----------

async function cmdLaunch(flags: Record<string, string | boolean>, keepAlive = false) {
  const runId = strFlag(flags, "run-id", "default")!;
  const scratchDir = scratchDirFor(runId);
  const stateFile = stateFileFor(runId);
  if (existsSync(stateFile)) {
    const prev = JSON.parse(readFileSync(stateFile, "utf8")) as RunState;
    if (isPidAlive(prev.pids.app) || isPidAlive(prev.pids.db) || isPidAlive(prev.pids.chrome)) {
      throw new Error(`Run "${runId}" is already active. Run cleanup --run-id ${runId} first or use another --run-id.`);
    }
  }

  const dbPort = Number(strFlag(flags, "db-port") ?? (await getFreePort()));
  const appPort = Number(strFlag(flags, "app-port") ?? (await getFreePort()));
  const cdpPort = Number(strFlag(flags, "cdp-port") ?? (await getFreePort()));
  const evidenceDir = resolve(strFlag(flags, "evidence-dir", defaultEvidenceDirFor(runId))!);
  const distDir = `.data/next-verify-${runId}`;
  const username = strFlag(flags, "username", "verifyuser")!;
  const password = strFlag(flags, "password", "VerifyPass123!")!;
  const noSeed = Boolean(flags["no-seed"]);

  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });
  const pgliteDir = join(scratchDir, "pglite");
  const chromeProfileDir = join(scratchDir, "chrome-profile");
  mkdirSync(pgliteDir, { recursive: true });
  mkdirSync(chromeProfileDir, { recursive: true });

  const dbUrl = `postgres://postgres:postgres@127.0.0.1:${dbPort}/postgres`;
  const appUrl = `http://127.0.0.1:${appPort}`;
  const cdpUrl = `http://127.0.0.1:${cdpPort}`;
  const tsxCli = resolve(REPO_ROOT, "node_modules/tsx/dist/cli.mjs");

  const spawnedPids: number[] = [];
  const rollback = () => {
    for (const pid of spawnedPids.reverse()) killPidTree(pid);
    try {
      rmSync(scratchDir, { recursive: true, force: true });
      rmSync(resolve(REPO_ROOT, distDir), { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  try {
    // 1. Start isolated PGlite DB
    const dbLogPath = join(scratchDir, "db.log");
    const dbLogFd = openSync(dbLogPath, "w");
    const dbProc = spawn(
      process.execPath,
      [tsxCli, resolve(REPO_ROOT, ".agents/skills/verify-stock/scripts/verify-db.ts"), "--port", String(dbPort), "--data-dir", pgliteDir],
      {
        cwd: REPO_ROOT,
        detached: true,
        stdio: ["ignore", dbLogFd, dbLogFd],
        windowsHide: true,
      },
    );
    dbProc.unref();
    if (!dbProc.pid) throw new Error("Failed to spawn verify-db");
    spawnedPids.push(dbProc.pid);

    await waitFor("verify-db READY", 45_000, async () => {
      if (!isPidAlive(dbProc.pid!)) {
        const log = existsSync(dbLogPath) ? readFileSync(dbLogPath, "utf8") : "";
        throw new Error(`verify-db exited early:\n${log}`);
      }
      const log = existsSync(dbLogPath) ? readFileSync(dbLogPath, "utf8") : "";
      return log.includes("[verify-db] READY") ? true : false;
    });

    // 2. Start isolated Next.js dev server
    const appLogPath = join(scratchDir, "app.log");
    const appLogFd = openSync(appLogPath, "w");
    const appEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: "development",
      DATABASE_URL: dbUrl,
      DATABASE_POOL_MAX: "1",
      BETTER_AUTH_URL: appUrl,
      BETTER_AUTH_TRUSTED_ORIGINS: appUrl,
      BETTER_AUTH_SECRET: "verify-stock-local-secret-32-chars-minimum",
      SIGNUP_ENABLED: "true",
      STOCK_LOOPBACK_DEV: "true",
      STOCK_DEV_USERNAME: username,
      STOCK_DEV_PASSWORD: password,
      STOCK_DEV_DIST_DIR: distDir,
      NO_PROXY: "cdn.tsetmc.com,apiv2.nobitex.ir,.solop.ir,localhost,127.0.0.1",
    };

    const appProc = spawn(process.execPath, [resolve(REPO_ROOT, "scripts/dev.mjs"), "-p", String(appPort)], {
      cwd: REPO_ROOT,
      env: appEnv,
      detached: true,
      stdio: ["ignore", appLogFd, appLogFd],
      windowsHide: true,
    });
    appProc.unref();
    if (!appProc.pid) throw new Error("Failed to spawn Next.js dev server");
    spawnedPids.push(appProc.pid);

    await waitFor("Next.js server HTTP readiness", 90_000, async () => {
      if (!isPidAlive(appProc.pid!)) {
        const log = existsSync(appLogPath) ? readFileSync(appLogPath, "utf8") : "";
        throw new Error(`Next.js exited early:\n${log}`);
      }
      const res = await fetch(`${appUrl}/api/auth/get-session`, { redirect: "manual" });
      return res.status === 200 ? true : false;
    });

    // 3. Seed baseline offline data (unless --no-seed)
    let seedInfo: Record<string, unknown> | undefined;
    if (!noSeed) {
      const seedRes = spawnSync(
        process.execPath,
        [
          tsxCli,
          resolve(REPO_ROOT, ".agents/skills/verify-stock/scripts/verify-seed.ts"),
          "--app-url",
          appUrl,
          "--username",
          username,
          "--password",
          password,
        ],
        {
          cwd: REPO_ROOT,
          env: appEnv,
          encoding: "utf8",
          timeout: 60_000,
        },
      );
      if (seedRes.status !== 0) {
        throw new Error(`verify-seed failed (exit ${seedRes.status}):\n${seedRes.stdout}\n${seedRes.stderr}`);
      }
      const lines = seedRes.stdout.trim().split(/\r?\n/);
      seedInfo = JSON.parse(lines[lines.length - 1]) as Record<string, unknown>;
    }

    // 4. Launch isolated headless Chrome with CDP
    const chromeBin = findChromeBinary();
    const chromeLogPath = join(scratchDir, "chrome.log");
    const chromeLogFd = openSync(chromeLogPath, "w");
    const chromeProc = spawn(
      chromeBin,
      [
        "--headless=new",
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${chromeProfileDir}`,
        "--window-size=1440,900",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "about:blank",
      ],
      {
        cwd: REPO_ROOT,
        detached: true,
        stdio: ["ignore", chromeLogFd, chromeLogFd],
        windowsHide: true,
      },
    );
    chromeProc.unref();
    if (!chromeProc.pid) throw new Error("Failed to spawn Chrome");
    spawnedPids.push(chromeProc.pid);

    await waitFor("Chrome CDP readiness", 30_000, async () => {
      const res = await fetch(`${cdpUrl}/json/list`);
      if (!res.ok) return false;
      const targets = (await res.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
      return targets.some((t) => t.type === "page" && t.webSocketDebuggerUrl);
    });

    const state: RunState = {
      runId,
      startedAt: new Date().toISOString(),
      gitRev: gitHead(),
      appPort,
      dbPort,
      cdpPort,
      appUrl,
      dbUrl,
      cdpUrl,
      distDir,
      scratchDir,
      evidenceDir,
      username,
      password,
      pids: {
        ...(keepAlive ? { supervisor: process.pid } : {}),
        db: dbProc.pid,
        app: appProc.pid,
        chrome: chromeProc.pid,
      },
      seed: seedInfo,
    };
    writeFileSync(stateFile, JSON.stringify(state, null, 2));
    console.log(JSON.stringify({ ok: true, ...state }, null, 2));

    if (keepAlive) {
      console.log(`[control-stock] READY runId=${runId} appUrl=${appUrl}`);
      const shutdown = () => {
        killPidTree(chromeProc.pid!);
        killPidTree(appProc.pid!);
        killPidTree(dbProc.pid!);
        process.exit(0);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
      // Keep supervisor event loop alive until cleanup kills it so Windows Job Objects do not reap children.
      setInterval(() => {}, 60_000);
      await new Promise(() => {});
    }
  } catch (err) {
    rollback();
    throw err;
  }
}

async function cmdDoctor(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);

  const checks: Record<string, unknown> = {
    runId,
    appUrl: state.appUrl,
    dbUrl: state.dbUrl,
    cdpUrl: state.cdpUrl,
    evidenceDir: state.evidenceDir,
    gitRevAtLaunch: state.gitRev,
    gitRevNow: gitHead(),
    pids: {
      db: { pid: state.pids.db, alive: isPidAlive(state.pids.db) },
      app: { pid: state.pids.app, alive: isPidAlive(state.pids.app) },
      chrome: { pid: state.pids.chrome, alive: isPidAlive(state.pids.chrome) },
    },
  };

  let ok = isPidAlive(state.pids.db) && isPidAlive(state.pids.app) && isPidAlive(state.pids.chrome);

  // Check DB
  try {
    const sql = postgres(state.dbUrl, { max: 1, connect_timeout: 5 });
    const rows = await sql`select count(*)::int as users from "user"`;
    await sql.end();
    checks.db = { ok: true, userCount: rows[0]?.users ?? 0 };
  } catch (err) {
    checks.db = { ok: false, error: String(err) };
    ok = false;
  }

  // Check HTTP
  try {
    const res = await fetch(`${state.appUrl}/api/auth/get-session`, { redirect: "manual" });
    checks.http = { ok: res.status === 200, status: res.status };
    if (res.status !== 200) ok = false;
  } catch (err) {
    checks.http = { ok: false, error: String(err) };
    ok = false;
  }

  // Check CDP
  try {
    const res = await fetch(`${state.cdpUrl}/json/list`);
    const targets = (await res.json()) as Array<{ type: string; url: string }>;
    const page = targets.find((t) => t.type === "page");
    checks.cdp = { ok: Boolean(page), currentUrl: page?.url ?? null };
    if (!page) ok = false;
  } catch (err) {
    checks.cdp = { ok: false, error: String(err) };
    ok = false;
  }

  console.log(JSON.stringify({ ok, checks }, null, 2));
  if (!ok) process.exit(1);
}

async function waitForPageSettled(cdp: CdpClient, timeoutMs = 15_000): Promise<void> {
  await waitFor("document ready", timeoutMs, async () => {
    const ready = await cdp.eval<string>("document.readyState");
    return ready === "complete";
  });
  await sleep(350);
}

async function cmdGoto(positional: string[], flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const target = positional[0];
  if (!target) throw new Error("Usage: goto <path-or-url>");
  const url = /^https?:\/\//.test(target) ? target : `${state.appUrl}${target.startsWith("/") ? "" : "/"}${target}`;
  const waitText = strFlag(flags, "wait-text");

  await withCdp(state, async (cdp) => {
    await cdp.send("Page.navigate", { url });
    await waitForPageSettled(cdp, 60_000);
    if (waitText) {
      await waitFor(`text "${waitText}"`, 45_000, async () => {
        const text = await cdp.eval<string>("document.body ? document.body.innerText : ''");
        return text.includes(waitText);
      });
    }
    const finalUrl = await cdp.eval<string>("location.href");
    const title = await cdp.eval<string>("document.title");
    console.log(JSON.stringify({ ok: true, url: finalUrl, title }));
  });
}

async function cmdLogin(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const viaForm = Boolean(flags.form);

  await withCdp(state, async (cdp) => {
    if (viaForm) {
      await cdp.send("Page.navigate", { url: `${state.appUrl}/?localLoginFailed=1` });
      await waitForPageSettled(cdp, 20_000);
      const result = await cdp.eval<{ ok: boolean; error?: string }>(`(() => {
        const setVal = (el, val) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
          setter.call(el, val);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const u = document.querySelector('input[name="username"]');
        const p = document.querySelector('input[name="password"]');
        const btn = document.querySelector('button[type="submit"]');
        if (!u || !p || !btn) return { ok: false, error: "Login form controls not found" };
        setVal(u, ${JSON.stringify(state.username)});
        setVal(p, ${JSON.stringify(state.password)});
        btn.click();
        return { ok: true };
      })()`);
      if (!result.ok) throw new Error(result.error ?? "Login form interaction failed");
    } else {
      await cdp.send("Page.navigate", { url: `${state.appUrl}/api/auth/local-login` });
    }

    await waitFor("redirect to /dashboard", 60_000, async () => {
      const href = await cdp.eval<string>("location.href");
      const ready = await cdp.eval<string>("document.readyState");
      return href.includes("/dashboard") && ready === "complete" ? href : false;
    });
    await sleep(400);
    const finalUrl = await cdp.eval<string>("location.href");
    const title = await cdp.eval<string>("document.title");
    console.log(JSON.stringify({ ok: true, url: finalUrl, title, method: viaForm ? "form" : "local-login" }));
  });
}

async function cmdClick(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const role = strFlag(flags, "role");
  const name = strFlag(flags, "name");
  const text = strFlag(flags, "text");
  const selector = strFlag(flags, "selector");
  if (!role && !name && !text && !selector) {
    throw new Error("Usage: click (--role <role> --name <name> | --text <text> | --selector <css>)");
  }

  await withCdp(state, async (cdp) => {
    const res = await cdp.eval<{ ok: boolean; matched?: string; error?: string }>(`(() => {
      const role = ${JSON.stringify(role ?? null)};
      const name = ${JSON.stringify(name ?? null)};
      const text = ${JSON.stringify(text ?? null)};
      const selector = ${JSON.stringify(selector ?? null)};

      const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
      };
      const implicitRole = (el) => {
        const explicit = el.getAttribute("role");
        if (explicit) return explicit;
        const tag = el.tagName.toLowerCase();
        if (tag === "button") return "button";
        if (tag === "a" && el.hasAttribute("href")) return "link";
        if (tag === "input") {
          const t = (el.getAttribute("type") || "text").toLowerCase();
          if (t === "checkbox") return "checkbox";
          if (t === "radio") return "radio";
          if (t === "submit" || t === "button") return "button";
          return "textbox";
        }
        if (tag === "textarea") return "textbox";
        if (tag === "select") return "combobox";
        return "";
      };
      const accName = (el) => {
        const aria = el.getAttribute("aria-label");
        if (aria) return norm(aria);
        const lb = el.getAttribute("aria-labelledby");
        if (lb) {
          const joined = lb.split(/\\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ");
          if (norm(joined)) return norm(joined);
        }
        return norm(el.innerText || el.textContent || el.getAttribute("title") || "");
      };

      let target = null;
      if (selector) {
        target = document.querySelector(selector);
      } else {
        const all = Array.from(document.querySelectorAll("button, a[href], input, select, textarea, [role], summary"));
        const matches = all.filter((el) => {
          if (!isVisible(el)) return false;
          if (role && implicitRole(el) !== role) return false;
          const n = accName(el);
          if (name && n !== name && !n.includes(name)) return false;
          if (text && !n.includes(text)) return false;
          return true;
        });
        // Prefer exact match when name is provided, and prefer elements inside an open dialog.
        matches.sort((a, b) => {
          const aDlg = a.closest('[role="dialog"]') ? 1 : 0;
          const bDlg = b.closest('[role="dialog"]') ? 1 : 0;
          if (aDlg !== bDlg) return bDlg - aDlg;
          const aExact = name && accName(a) === name ? 1 : 0;
          const bExact = name && accName(b) === name ? 1 : 0;
          return bExact - aExact;
        });
        target = matches[0] || null;
      }

      if (!target) return { ok: false, error: "Element not found" };
      target.scrollIntoView({ block: "center" });
      target.click();
      return { ok: true, matched: accName(target) || target.tagName };
    })()`);
    if (!res.ok) throw new Error(`click failed: ${res.error}`);
    await sleep(450);
    console.log(JSON.stringify(res));
  });
}

async function cmdFill(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const label = strFlag(flags, "label") ?? strFlag(flags, "name");
  const placeholder = strFlag(flags, "placeholder");
  const selector = strFlag(flags, "selector");
  const value = strFlag(flags, "value");
  if (value === undefined || (!label && !placeholder && !selector)) {
    throw new Error("Usage: fill (--label <text> | --name <text> | --placeholder <text> | --selector <css>) --value <value>");
  }

  await withCdp(state, async (cdp) => {
    const res = await cdp.eval<{ ok: boolean; matched?: string; error?: string }>(`(() => {
      const label = ${JSON.stringify(label ?? null)};
      const placeholder = ${JSON.stringify(placeholder ?? null)};
      const selector = ${JSON.stringify(selector ?? null)};
      const value = ${JSON.stringify(value)};
      const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
      };

      const fieldLabel = (el) => {
        if (el.getAttribute("aria-label")) return norm(el.getAttribute("aria-label"));
        if (el.id) {
          const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (l) return norm(l.textContent);
        }
        const parentLabel = el.closest("label");
        if (parentLabel) return norm(parentLabel.textContent);
        return norm(el.getAttribute("placeholder") || el.getAttribute("name") || "");
      };

      let target = null;
      if (selector) {
        target = document.querySelector(selector);
      } else {
        const inputs = Array.from(document.querySelectorAll("input, textarea")).filter(isVisible);
        const matches = inputs.filter((el) => {
          if (label && !fieldLabel(el).includes(label)) return false;
          if (placeholder && !norm(el.getAttribute("placeholder")).includes(placeholder)) return false;
          return true;
        });
        matches.sort((a, b) => {
          const aDlg = a.closest('[role="dialog"]') ? 1 : 0;
          const bDlg = b.closest('[role="dialog"]') ? 1 : 0;
          return bDlg - aDlg;
        });
        target = matches[0] || null;
      }

      if (!target) return { ok: false, error: "Input element not found" };
      target.focus();
      const proto = target.tagName.toLowerCase() === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
      setter.call(target, value);
      target.dispatchEvent(new Event("input", { bubbles: true }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, matched: fieldLabel(target) || target.id || target.name || target.tagName };
    })()`);
    if (!res.ok) throw new Error(`fill failed: ${res.error}`);
    await sleep(200);
    console.log(JSON.stringify(res));
  });
}

async function cmdWait(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const text = strFlag(flags, "text");
  const urlSub = strFlag(flags, "url");
  const ms = Number(strFlag(flags, "ms", "0"));
  const timeoutMs = Number(strFlag(flags, "timeout", "15000"));

  if (ms > 0) {
    await sleep(ms);
    console.log(JSON.stringify({ ok: true, waitedMs: ms }));
    return;
  }

  await withCdp(state, async (cdp) => {
    if (text) {
      await waitFor(`text "${text}"`, timeoutMs, async () => {
        const body = await cdp.eval<string>("document.body ? document.body.innerText : ''");
        return body.includes(text);
      });
    }
    if (urlSub) {
      await waitFor(`url containing "${urlSub}"`, timeoutMs, async () => {
        const href = await cdp.eval<string>("location.href");
        return href.includes(urlSub);
      });
    }
    const href = await cdp.eval<string>("location.href");
    console.log(JSON.stringify({ ok: true, url: href }));
  });
}

async function cmdSnapshot(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const outPath = strFlag(flags, "path");

  await withCdp(state, async (cdp) => {
    const snap = await cdp.eval<Record<string, unknown>>(`(() => {
      const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
      };
      const headings = Array.from(document.querySelectorAll("h1, h2, h3")).filter(isVisible).map((el) => el.tagName + ": " + norm(el.innerText));
      const alerts = Array.from(document.querySelectorAll('[role="alert"], [role="status"], [data-sonner-toast]')).filter(isVisible).map((el) => norm(el.innerText));
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(isVisible).map((el) => norm(el.innerText).slice(0, 300));
      const buttons = Array.from(document.querySelectorAll("button")).filter(isVisible).map((el) => ({
        name: norm(el.getAttribute("aria-label") || el.innerText),
        disabled: el.disabled,
      })).filter((b) => b.name);
      const links = Array.from(document.querySelectorAll("a[href]")).filter(isVisible).map((el) => ({
        name: norm(el.getAttribute("aria-label") || el.innerText),
        href: el.getAttribute("href"),
      })).filter((l) => l.name);
      const text = norm(document.body ? document.body.innerText : "");
      return {
        url: location.href,
        title: document.title,
        headings,
        alerts,
        dialogs,
        buttons,
        links,
        textExcerpt: text.slice(0, 2500),
      };
    })()`);

    const formatted = JSON.stringify(snap, null, 2);
    if (outPath) {
      const target = resolve(outPath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, formatted, "utf8");
      console.log(JSON.stringify({ ok: true, path: target, url: snap.url, title: snap.title, headings: snap.headings }));
    } else {
      console.log(formatted);
    }
  });
}

async function cmdScreenshot(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const outPath = strFlag(flags, "path");
  if (!outPath) throw new Error("Usage: screenshot --path <file.png>");
  const viewportOnly = Boolean(flags.viewport);

  await withCdp(state, async (cdp) => {
    const res = await cdp.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: !viewportOnly,
    });
    const target = resolve(outPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(res.data, "base64"));
    console.log(JSON.stringify({ ok: true, path: target, bytes: Buffer.byteLength(res.data, "base64") }));
  });
}

async function cmdDbQuery(positional: string[], flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const state = loadState(runId);
  const query = positional.join(" ").trim();
  if (!query) throw new Error("Usage: db-query \"SELECT ...\"");
  if (!/^\s*(select|with)\b/i.test(query)) {
    throw new Error("db-query only permits read-only SELECT / WITH queries.");
  }

  const sql = postgres(state.dbUrl, { max: 1, connect_timeout: 5 });
  try {
    const rows = await sql.unsafe(query);
    console.log(JSON.stringify({ ok: true, rowCount: rows.length, rows }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  } finally {
    await sql.end();
  }
}

async function cmdCleanup(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const scratchDir = scratchDirFor(runId);
  const stateFile = stateFileFor(runId);
  const distDir = resolve(REPO_ROOT, `.data/next-verify-${runId}`);
  let evidenceDir = defaultEvidenceDirFor(runId);

  if (existsSync(stateFile)) {
    const state = JSON.parse(readFileSync(stateFile, "utf8")) as RunState;
    evidenceDir = state.evidenceDir;
    killPidTree(state.pids.chrome);
    killPidTree(state.pids.app);
    killPidTree(state.pids.db);
    if (state.pids.supervisor) killPidTree(state.pids.supervisor);
    await sleep(600);
  }

  // Remove scratch and isolated Next distDir, NEVER remove evidenceDir.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      rmSync(scratchDir, { recursive: true, force: true });
      rmSync(distDir, { recursive: true, force: true });
      break;
    } catch {
      await sleep(500);
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        runId,
        cleanedScratch: !existsSync(scratchDir),
        cleanedDistDir: !existsSync(distDir),
        evidenceDirPreserved: existsSync(evidenceDir),
        evidenceDir,
      },
      null,
      2,
    ),
  );
}

async function cmdWaitReady(flags: Record<string, string | boolean>) {
  const runId = strFlag(flags, "run-id", "default")!;
  const timeoutMs = Number(strFlag(flags, "timeout", "120000"));
  const state = await waitFor(`verify-stock run "${runId}" state.json`, timeoutMs, async () => {
    const file = stateFileFor(runId);
    if (!existsSync(file)) return false;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as RunState;
      return isPidAlive(parsed.pids.app) && isPidAlive(parsed.pids.db) && isPidAlive(parsed.pids.chrome) ? parsed : false;
    } catch {
      return false;
    }
  });
  console.log(JSON.stringify({ ok: true, ...state }, null, 2));
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseFlags(rest);

  switch (command) {
    case "launch":
      return cmdLaunch(flags, false);
    case "serve":
      return cmdLaunch(flags, true);
    case "wait-ready":
      return cmdWaitReady(flags);
    case "doctor":
      return cmdDoctor(flags);
    case "login":
      return cmdLogin(flags);
    case "goto":
      return cmdGoto(positional, flags);
    case "click":
      return cmdClick(flags);
    case "fill":
      return cmdFill(flags);
    case "wait":
      return cmdWait(flags);
    case "snapshot":
      return cmdSnapshot(flags);
    case "screenshot":
      return cmdScreenshot(flags);
    case "db-query":
      return cmdDbQuery(positional, flags);
    case "cleanup":
      return cmdCleanup(flags);
    default:
      console.error(
        "Usage: pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts <launch|doctor|login|goto|click|fill|wait|snapshot|screenshot|db-query|cleanup> [options]",
      );
      process.exit(1);
  }
}

main().catch((err) => {
  console.error("[control-stock] ERROR:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
