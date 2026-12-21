# دستیار بورس (`stock`) verification map

This directory is the maintained source for verifying the user-facing behavior of **دستیار بورس**. Read this index before driving the app, then follow the matching feature file as the recipe.

## Baseline preconditions

- Launch an isolated run with `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts launch --run-id <runId>`.
- Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts doctor --run-id <runId>` and confirm `ok: true` with all three PIDs (`db`, `app`, `chrome`) alive.
- Baseline seeded state includes user `verifyuser` / `VerifyPass123!`, instruments `فولاد` and `توسکا` with daily prices, holder `خودم`, brokers `مفید` and `آگاه`, two accounts (`خودم · مفید (حساب اصلی)` and `خودم · آگاه`) with opening balances and one sell trade, and two portfolios (`همه‌ی دارایی‌های من` and `فقط مفید`).
- Never drive a pre-existing `pnpm dev` instance or touch the production database or `.data/dev-pglite`.

## Driving conventions

- Start every recipe from the authenticated baseline state unless its preconditions specify `--no-seed` or logged-out state.
- Prefer ARIA roles, accessible names, and `<label>` text over CSS selectors or DOM positions.
- Run every browser and DB check through `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts ... --run-id <runId>`.
- Always run `cleanup --run-id <runId>` when done (and after any failed iteration). Proof artifacts live in `evidenceDir` and survive cleanup.

## Proof and skip reporting

- Capture both the user action and the resulting state, not only a toast message.
- UI proof includes a structured `snapshot` (`.json`) and a `screenshot` (`.png`) with the page heading and sidebar (`دستیار بورس`) visible.
- Mutation proof includes a reloaded UI view plus a read-only `db-query` confirming the stored database row.
- Report any unreachable path (such as live LLM streaming, MinIO upload, or live TSETMC/Bale integration when credentials/network are absent) with the attempted command and the exact missing prerequisite. Never weaken a journey to make it pass.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by exactly four H2 sections in this order:

1. `Sub-features` — short IDs with one line per behavior.
2. `How to get to it (user POV)` — every user entry point.
3. `Driving it with control-stock` — starts with `Preconditions:` and uses labeled bullets pairing each user action with an exact command and observable result.
4. `Gotchas` — traps that can waste or invalidate a verification run.

## Features

- [Authentication & Session](./auth.md) covers login form validation, real sign-in, loopback local-login, sign-up page, and session redirect.
- [Dashboard & Portfolio Scope](./dashboard.md) covers net worth KPI cards, holdings table, portfolio comparison table, and scope switching via `?portfolio=`.
- [Portfolios, Holders & Accounts](./portfolios-accounts.md) covers listing brokerage accounts, creating a holder/account/portfolio, and opening an account ledger view.
- [Proposals & Approval Queue](./proposals.md) covers the pending proposals table, status badges, detail view, and approve/reject controls.
- [Decision Journal & Personal Rules](./journal.md) covers journal KPI cards, creating a trading decision with thesis/invalidation, and managing personal risk rules.
- [Channels & What-If Branches](./channels.md) covers pasting a signal, forking a What-If branch, viewing analyst scorecards, and context cursor controls.
- [Assistant, Memory & Settings](./assistant-settings.md) covers starting a conversation, long-term assistant memory, Bale link card, MCP connectors, and assistant skills (`SKILL.md`).
