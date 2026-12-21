---
name: verify-stock
description: "Drive and verify the real دستیار بورس (stock) Next.js web application end-to-end against an isolated throwaway Postgres (PGlite) database and headless Chrome CDP session. Use whenever verifying UI flows, server actions, auth, portfolio/ledger behavior, journal, proposals, channels, assistant, or settings changes."
---

# Verify `stock` (دستیار بورس)

This project-local verification skill drives the real **دستیار بورس** Next.js 16 web application (`src/app/`) through headless Chrome (CDP) against an isolated, throwaway PGlite PostgreSQL database and isolated Next.js `distDir`. It never touches the production database or `.data/dev-pglite`, and multiple runs can execute side by side by passing distinct `--run-id` values.

Read [`features/README.md`](./features/README.md) before driving a feature. Each feature file is the maintained user-POV recipe for that surface.

## Launch

Start a fresh, isolated verification instance (throwaway PGlite DB + Drizzle migrations + Next.js dev server on `127.0.0.1` + deterministic offline baseline seed + headless Chrome CDP):

```powershell
# Preferred in agent shells / Windows Job Objects (run as a background daemon):
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts serve --run-id <runId>

# Wait until serve finishes migrating, compiling, seeding, and starting Chrome:
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait-ready --run-id <runId>
```

(`launch --run-id <runId>` is also available for interactive terminals where background child processes are not reaped on exit; in agent tool runners that use Windows Job Objects, always use `serve` as a daemon + `wait-ready`.)

Options:
- `--run-id <id>`: Isolates ports, scratch dir (`<tmpdir>/verify-stock-run-<id>`), Next.js `distDir` (`.data/next-verify-<id>`), and evidence dir (`<tmpdir>/verify-stock-evidence/<id>`). Defaults to `default`.
- `--evidence-dir <path>`: Custom directory where proof artifacts (screenshots, snapshots) are stored. Must stay outside the scratch dir.
- `--no-seed`: Starts from an empty migrated database (no user, no accounts) for testing fresh sign-up or empty-state flows.
- `--app-port`, `--db-port`, `--cdp-port`: Override auto-allocated loopback ports.

Readiness means all four hold before `launch` returns:
1. `verify-db.ts` has applied all migrations in `drizzle/` and printed `[verify-db] READY`.
2. Next.js (`scripts/dev.mjs`) responds `200` on `/api/auth/get-session` with `STOCK_LOOPBACK_DEV=true`, `DATABASE_POOL_MAX=1`, and isolated `STOCK_DEV_DIST_DIR=.data/next-verify-<runId>`.
3. `verify-seed.ts` has registered `verifyuser` via the real `/api/auth/sign-up/email` endpoint, bootstrapped the workspace, and seeded offline instruments (`فولاد`, `توسکا`), daily prices, two accounts (`خودم · مفید`, `خودم · آگاه`), opening balances, one sell trade, and two portfolios (`همه‌ی دارایی‌های من`, `فقط مفید`).
4. Headless Chrome (or Edge fallback; override with `CHROME_PATH`) has an active CDP page target.

`launch` refuses to start if `--run-id` already has live PIDs. If any startup step fails, `launch` automatically rolls back spawned processes and scratch directories.

## Doctor

Run this read-only health check before the first drive and immediately after any unexpected failure:

```powershell
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts doctor --run-id <runId>
```

`doctor` exits `0` only when:
- All three recorded PIDs (`db`, `app`, `chrome`) are alive.
- Postgres responds to `SELECT count(*) FROM "user"` on our isolated `dbUrl`.
- Next.js responds `200` on `/api/auth/get-session` on our `appUrl`.
- Chrome CDP `/json/list` exposes a live `page` target.
- Reports `gitRevAtLaunch` vs `gitRevNow` so you can spot code changes made after launch.

Never drive an instance that `doctor` reports unhealthy, and never drive a user's pre-existing `pnpm dev` server.

## Drive

Every command accepts `--run-id <runId>` (defaults to `default`). Prefer accessible names, ARIA roles, and `<label>` text over CSS selectors or coordinates.

```powershell
# Authenticate through the real login form (/?localLoginFailed=1) or local-login shortcut
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts login --run-id <runId> --form
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts login --run-id <runId>

# Navigate to an app route and wait for text
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /portfolios --run-id <runId> --wait-text "پورتفولیوها"

# Click by ARIA role + accessible name (prefers elements inside an open dialog)
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role button --name "سهامدار"

# Fill inputs by visible <label> text, placeholder, or selector
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts fill --run-id <runId> --label "نام" --value "پدر"

# Wait for UI text or URL transition
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait --run-id <runId> --text "سهامدار ثبت شد."
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait --run-id <runId> --url "/dashboard"

# Capture structured accessibility/DOM snapshot and PNG screenshot
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/<feature>/after.json"
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/<feature>/after.png"

# Read-only SQL verification of persisted database side effects
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts db-query "SELECT name FROM holder ORDER BY created_at" --run-id <runId>
```

## Evidence

Store all proof artifacts under the run's `evidenceDir` (printed by `launch` and `doctor`, default `<tmpdir>/verify-stock-evidence/<runId>`), organized by feature ID (e.g., `<evidenceDir>/portfolios-accounts/`).

Proof standards:
- Exercise the real user path (UI forms, dialogs, links, navigation) — never call internal setters or bypass auth/server actions.
- Capture both the action and the resulting state (before/after or action + reloaded view), not only a toast banner.
- Include at least one structured `snapshot` (`.json`) and one `screenshot` (`.png`) with the page heading and sidebar identity (`دستیار بورس`) visible.
- For mutations (creating a holder/account/portfolio, recording a ledger event, adding a journal decision, creating a branch/signal), verify the persisted row via `db-query` **and** a reloaded UI view.
- External systems (live LLM gateway, MinIO S3, TSETMC/Nobitex network, Bale bot) are not required for baseline offline verification. If a journey requires one of those external credentials/networks and they are absent, report it as unreachable with the exact missing prerequisite rather than weakening the journey.

## Cleanup

Always tear down the verification run when finished — **and after any failed attempt** — so no Chrome, Next.js, or PGlite processes or ports are stranded:

```powershell
pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts cleanup --run-id <runId>
```

`cleanup` kills **only** the exact PIDs recorded in `<tmpdir>/verify-stock-run-<runId>/state.json` (never kills by process name), deletes the scratch directory (`pglite/`, `chrome-profile/`, logs) and `.data/next-verify-<runId>`, and **never deletes `evidenceDir`**. Confirm `evidenceDirPreserved: true` in its JSON output and verify your proof files still exist after cleanup.

## Helpers

All helper scripts live in `.agents/skills/verify-stock/scripts/` and run with the repo's installed `pnpm tsx`:

- `scripts/control-stock.ts`: Primary CLI harness (`launch`, `doctor`, `login`, `goto`, `click`, `fill`, `wait`, `snapshot`, `screenshot`, `db-query`, `cleanup`).
- `scripts/verify-db.ts`: Invoked by `control-stock.ts launch` to run an isolated PGlite Postgres socket server with `drizzle/` migrations applied.
- `scripts/verify-seed.ts`: Invoked by `control-stock.ts launch` to register `verifyuser` via Better Auth and insert deterministic offline instruments, daily prices, accounts, ledger entries, and portfolios.

## Feature Map

See [`features/README.md`](./features/README.md) for baseline preconditions, driving conventions, and all feature recipes:

- [Authentication & Session](./features/auth.md)
- [Dashboard & Portfolio Scope](./features/dashboard.md)
- [Portfolios, Holders & Accounts](./features/portfolios-accounts.md)
- [Proposals & Approval Queue](./features/proposals.md)
- [Decision Journal & Personal Rules](./features/journal.md)
- [Channels & What-If Branches](./features/channels.md)
- [Assistant, Memory & Settings](./features/assistant-settings.md)
