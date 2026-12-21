# Assistant, Memory & Settings

Assistant provides multi-conversation chat (`/assistant`, `/assistant/new`, `/assistant/[id]`), long-term memory review (`حافظهٔ بلندمدت دستیار`), and Bale bot linking; Settings (`/settings`) manages external MCP connectors (`کانکتورهای MCP`) and versioned assistant skills (`اسکیل‌ها`).

## Sub-features

- `assistant-index` renders conversation list, `گفتگوی تازه` link, Bale link card, and active/pending memory panel at `/assistant`.
- `assistant-new-chat` opens `/assistant/new` with the chat composer ready to start a thread.
- `settings-connectors` displays MCP connectors at `/settings` and lets write-capable users add or toggle tools.
- `settings-skills` displays versioned `SKILL.md` entries at `/settings` with create/edit/import/export controls.

## How to get to it (user POV)

- Click `دستیار` in the right sidebar (or navigate to `/assistant`), then click `گفتگوی تازه` to open `/assistant/new`.
- Click `تنظیمات` in the right sidebar (or navigate to `/settings`).

## Driving it with control-stock

Preconditions:

- Isolated run `<runId>` is healthy (`doctor` reports `ok: true`) with seeded baseline data.
- Browser is signed in (`login --run-id <runId>`).

- **Open assistant page.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /assistant --run-id <runId> --wait-text "حافظهٔ بلندمدت دستیار"`. Heading `دستیار`, button/link `گفتگوی تازه`, `اتصال به بات بله`, and `حافظهٔ بلندمدت دستیار` appear.
- **Capture assistant proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/assistant-settings/assistant.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/assistant-settings/assistant.png"`.
- **Open settings page.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts goto /settings --run-id <runId> --wait-text "کانکتورهای MCP"`. Heading `تنظیمات`, `کانکتورهای MCP`, and `اسکیل‌ها` appear.
- **Capture settings proof.** Run `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts snapshot --run-id <runId> --path "<evidenceDir>/assistant-settings/settings.json"` and `pnpm tsx .agents/skills/verify-stock/scripts/control-stock.ts screenshot --run-id <runId> --path "<evidenceDir>/assistant-settings/settings.png"`.

## Gotchas

- Sending a live chat prompt on `/assistant/new` requires a valid `LLM_GATEWAY_API_KEY` and reachable `LLM_GATEWAY_URL`. When running offline or without gateway credentials, verify `/assistant` and `/assistant/new` UI rendering and report live LLM streaming as `verified-unreachable` due to missing `LLM_GATEWAY_API_KEY`.
- Adding encrypted MCP connector headers on `/settings` requires `ENCRYPTION_KEY` (64 hex characters) in the environment; if unset, connector secret storage will fail with a configuration error.
