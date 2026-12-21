# Decision Journal & Personal Rules

The Decision Journal lets the user lock in a trade thesis, invalidation condition, and pre-mortem before acting, track process-vs-outcome quadrants and realized R-multiples, and manage personal risk rules checked against trades.

## Sub-features

- `journal-kpis` displays adherence rate, average R-multiple, dangerous wins, and due-for-review counters.
- `journal-rules` renders the `قواعد شخصی` panel where active risk rules can be added or toggled.
- `journal-create-decision` creates a new journal decision through the `تصمیم جدید` dialog and persists it to `journal_entry`.
- `journal-review-decision` lets the user review an open decision and record outcome/lesson.

## How to get to it (user POV)

- Click `ژورنال و قواعد` in the right sidebar, or navigate to `/journal`.
- Click `تصمیم جدید` in the header to open the new-decision dialog.

## Driving it with control-stock

Preconditions:

- Isolated run `<runId>` is healthy (`doctor` reports `ok: true`) with seeded baseline data.
- Browser is signed in (`login --run-id <runId>`).

- **Open journal page.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /journal --run-id <runId> --wait-text "ژورنال تصمیم و قواعد شخصی"`. Heading `ژورنال تصمیم و قواعد شخصی`, the four KPI cards, `قواعد شخصی`, and `ژورنال تصمیم‌ها` appear.
- **Capture before state.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/journal/before.json"`.
- **Open new decision dialog.** Click `تصمیم جدید`. Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role button --name "تصمیم جدید"`. The decision dialog opens with symbol, thesis, invalidation, and price fields.
- **Verify persisted entries via DB.** After submitting a decision (with symbol and thesis filled), reload `/journal` and run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts db-query "SELECT symbol, action, thesis FROM journal_entry ORDER BY created_at DESC LIMIT 5" --run-id <runId>`. The new entry appears both in the UI list and in Postgres.
- **Proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/journal/after.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/journal/after.png"`.

## Gotchas

- The `NewDecisionDialog` accepts either a picked instrument from `InstrumentPicker` (which queries `/api/instruments`) or a manual symbol string; when offline, use the manual symbol input or seeded symbols (`فولاد`, `توسکا`).
- Dates use Jalali format (`YYYY/MM/DD`), pre-filled with today's Tehran date.
