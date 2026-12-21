# Channels & What-If Branches

Channels tracks forwarded analyst messages and signals, evaluates analyst scorecards net of Iranian market fees, and lets the user fork What-If portfolio branches (`شاخه‌های آزمایشی`) to compare hypothetical trades against `main` and `do-nothing`.

## Sub-features

- `channels-overview` renders inbox binding/context cursor controls, What-If branches table, analyst scorecards, and active feed.
- `channels-fork-branch` creates a new What-If branch from `main` via the `ساخت شاخهٔ جدید` dialog and persists it to `what_if_branch`.
- `channels-paste-signal` lets the user paste a manual analyst signal via the paste-signal dialog.
- `channels-context-cursor` updates the active time window / focus filter controlling which messages enter the assistant context.

## How to get to it (user POV)

- Click `کانال‌ها و شاخه‌ها` in the right sidebar, or navigate to `/channels`.
- Click the paste-signal or fork-branch buttons in the page header.

## Driving it with control-stock

Preconditions:

- Isolated run `<runId>` is healthy (`doctor` reports `ok: true`) with seeded baseline data.
- Browser is signed in (`login --run-id <runId>`).

- **Open channels page.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /channels --run-id <runId> --wait-text "کانال‌ها و شاخه‌های آزمایشی"`. Heading `کانال‌ها و شاخه‌های آزمایشی` plus the cards `کانال اینباکس بله و کنترل کانتکست`, `درخت شاخه‌های آزمایشی`, `کارنامهٔ کانال‌ها و تحلیلگران`, and `فید بازهٔ فعال` appear.
- **Verify persisted branches via DB.** After forking a branch from the header dialog, reload `/channels` and run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts db-query "SELECT name, allocation_mode FROM what_if_branch ORDER BY created_at DESC LIMIT 5" --run-id <runId>`. The branch appears in both the table and Postgres.
- **Proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/channels/overview.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/channels/overview.png"`.

## Gotchas

- Live Bale channel forwarding and Telegram Serverless (`/api/channels/ingest`) push require `BALE_BOT_TOKEN` or `CHANNEL_INGEST_SECRET`; report those external integrations as unreachable when secrets are absent.
- The `main` net worth shown in the What-If card description uses the seeded offline prices (`price_daily`), so it works offline without live TSETMC access.
