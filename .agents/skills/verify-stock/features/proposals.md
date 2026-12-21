# Proposals & Approval Queue

Proposals is the human-in-the-loop gate where every change proposed from Excel/screenshot imports, channels, or the AI assistant waits for explicit user approval or rejection before touching the ledger.

## Sub-features

- `proposals-empty` displays the empty state (`پیشنهادی نیست`) when no proposals exist yet.
- `proposals-list` renders pending, approved, rejected, or expired proposals with status badges and quick actions.
- `proposals-detail` opens `/proposals/[id]` for inspecting line items and approving or rejecting a proposal.

## How to get to it (user POV)

- Click `پیشنهادها` in the right sidebar (which also shows a badge count when pending proposals exist), or navigate to `/proposals`.
- Click a proposal title link in the table to open `/proposals/[id]`.

## Driving it with control-stock

Preconditions:

- Isolated run `<runId>` is healthy (`doctor` reports `ok: true`) with seeded baseline data.
- Browser is signed in (`login --run-id <runId>`).

- **Open proposals page.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /proposals --run-id <runId> --wait-text "پیشنهادها"`. Heading `پیشنهادها` appears; on a fresh baseline seed with no imported files or assistant proposals, the empty state `پیشنهادی نیست` renders cleanly.
- **Verify proposals table in DB matches UI.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts db-query "SELECT id, title, status FROM proposal ORDER BY created_at DESC LIMIT 10" --run-id <runId>`. The row count matches what the table displays.
- **Proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/proposals/list.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/proposals/list.png"`.

## Gotchas

- Creating a proposal through the UI normally comes from uploading a broker Excel/screenshot on `/accounts/[id]`, clicking a signal action on `/channels`, or asking the assistant to propose a trade. Screenshot/LLM extraction requires `LLM_GATEWAY_API_KEY`; report those entry points as unreachable when the gateway credential is not configured.
- Pending proposals have an `expiresAt` timestamp; an expired pending proposal displays as `منقضی` instead of `در انتظار تأیید`.
