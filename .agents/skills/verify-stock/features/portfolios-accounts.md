# Portfolios, Holders & Accounts

Portfolios lets the user manage shareholders (`سهامدار`), brokerage accounts (`حساب کارگزاری`), and named portfolio groupings (`پورتفولیوها`), and drill into any account's ledger at `/accounts/[id]`.

## Sub-features

- `portfolios-list` renders seeded brokerage accounts (`مفید`, `آگاه`) and portfolio cards (`همه‌ی دارایی‌های من`, `فقط مفید`).
- `holder-create` adds a new shareholder via the `سهامدار` dialog and persists it to the `holder` table.
- `account-create` adds a new brokerage account via the `حساب کارگزاری` dialog and displays it in the accounts table.
- `account-ledger-view` opens `/accounts/[id]` showing holdings, cash, and ledger event history (`دفتر کل`) plus trade/cash dialogs.

## How to get to it (user POV)

- Click `پورتفولیوها` in the right sidebar, or navigate to `/portfolios`.
- Click `سهامدار` or `حساب کارگزاری` buttons in the page header to open creation dialogs.
- Click a shareholder link or `مشاهده` / `ثبت تراز افتتاحیه` on any account row to open `/accounts/[id]`.

## Driving it with control-stock

Preconditions:

- Isolated run `<runId>` is healthy (`doctor` reports `ok: true`) with seeded baseline data.
- Browser is signed in (`login --run-id <runId>`).

- **Open portfolios page.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /portfolios --run-id <runId> --wait-text "حساب‌های کارگزاری"`. The table shows `مفید` and `آگاه` accounts, and the portfolio cards show `همه‌ی دارایی‌های من` and `فقط مفید`.
- **Capture before state.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/portfolios-accounts/before.json"`.
- **Create a new holder.** Click `سهامدار`, fill `نام` with `پدر`, and click `ثبت`. Run:
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role button --name "سهامدار"`
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts fill --run-id <runId> --label "نام" --value "پدر"`
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role button --name "ثبت"`
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait --run-id <runId> --text "سهامدار ثبت شد."`
- **Verify holder persisted in DB.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts db-query "SELECT name FROM holder ORDER BY created_at" --run-id <runId>`. The result includes both `خودم` and `پدر`.
- **Create a new brokerage account.** Click `حساب کارگزاری`, fill `کارگزاری` with `کاریزما`, fill `توضیح (اختیاری)` with `حساب تستی`, and click `ثبت`. Run:
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role button --name "حساب کارگزاری"`
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts fill --run-id <runId> --label "کارگزاری" --value "کاریزما"`
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts fill --run-id <runId> --label "توضیح (اختیاری)" --value "حساب تستی"`
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role button --name "ثبت"`
  - `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait --run-id <runId> --text "کاریزما"`
- **Reload and confirm persistence.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /portfolios --run-id <runId> --wait-text "کاریزما"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts db-query "SELECT b.name AS broker, a.label FROM brokerage_account a JOIN broker b ON b.id = a.broker_id ORDER BY a.created_at" --run-id <runId>`. The new `کاریزما` account with `ثبت تراز افتتاحیه` button persists across reload and appears in Postgres.
- **Open an account ledger page.** Click `مشاهده` on a seeded account. Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts click --run-id <runId> --role link --name "مشاهده"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts wait --run-id <runId> --url "/accounts/"`. The account page displays `خودم · مفید` (or `آگاه`), holdings, and ledger entries.
- **Proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/portfolios-accounts/after.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/portfolios-accounts/after.png"`.

## Gotchas

- `brokerage_account` enforces a unique `(holder_id, broker_id)` constraint. Creating a second `خودم · مفید` account fails; use a distinct broker (like `کاریزما`) or a different holder.
- The `ثبت` button inside dialogs stays disabled until required fields (`نام` for holder, `کارگزاری` for account) are non-empty.
- Accounts without any opening balance show `ثبت تراز افتتاحیه`; accounts with a seeded opening balance show `مشاهده`.
