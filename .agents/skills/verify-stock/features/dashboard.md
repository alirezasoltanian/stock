# Dashboard & Portfolio Scope

The Dashboard summarizes net worth, open and realized PnL, cash balance, consolidated holdings across accounts, and a comparison table across portfolios, with a scope selector to filter by a single portfolio.

## Sub-features

- `dashboard-kpis` displays four KPI cards: `ارزش خالص`, `سود و زیان باز`, `سود و زیان محقق‌شده`, and `نقد`.
- `dashboard-holdings` lists consolidated holdings (`فولاد`, `توسکا`) with weighted average cost basis.
- `dashboard-comparison` shows `مقایسه‌ی پورتفولیوها` when two or more portfolios exist.
- `dashboard-scope-filter` filters the dashboard to one portfolio via the comparison link or `?portfolio=<id>`.

## How to get to it (user POV)

- Sign in (automatically lands on `/dashboard`).
- Click `داشبورد` or the `دستیار بورس` logo in the right sidebar.
- Click a portfolio name inside `مقایسه‌ی پورتفولیوها` or on `/portfolios` to open `/dashboard?portfolio=<id>`.

## Driving it with control-stock

Preconditions:

- Isolated run `<runId>` is healthy (`doctor` reports `ok: true`) with seeded baseline data.
- Browser is signed in (`login --run-id <runId>`).

- **Open dashboard.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /dashboard --run-id <runId> --wait-text "ارزش خالص"`. Heading `داشبورد` and all four KPI cards appear, along with `دارایی‌ها` (`فولاد`, `توسکا`) and `مقایسه‌ی پورتفولیوها`.
- **Capture baseline state.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/dashboard/all-accounts.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/dashboard/all-accounts.png"`.
- **Switch scope to a single portfolio.** Click the `فقط مفید` link in `مقایسه‌ی پورتفولیوها`. Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role link --name "فقط مفید"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait --run-id <runId> --url "portfolio="`. The URL updates to `/dashboard?portfolio=<id>`, and the holdings table narrows to only `مفید` holdings (`فولاد`, without `توسکا`).
- **Proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/dashboard/scoped-mofid.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/dashboard/scoped-mofid.png"`. Compare both snapshots to confirm net worth and holdings changed for the scoped portfolio.

## Gotchas

- If TSETMC/Nobitex network is unreachable (e.g., offline or blocked IP), seeded `price_daily` rows keep holdings valued, while benchmark series (`شاخص کل`, `تتر`) may show `—` or a single-day note (`نمودار از روز معاملاتی بعد پر می‌شود.`). That is expected offline behavior, not a dashboard failure.
- On a `--no-seed` run with zero accounts, `/dashboard` renders the empty state `هنوز حسابی ثبت نشده` with a `ثبت حساب` button instead of KPI cards.
