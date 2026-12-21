// Copy this file to `secrets.js` (git-ignored) and fill in your real values before running `npx tgcloud push`.
export const SECRETS = {
  // Telegram bot token (needed only to download photo/voice/PDF files from api.telegram.org/file/bot<TOKEN>/...)
  TELEGRAM_BOT_TOKEN: "YOUR_TELEGRAM_BOT_TOKEN",

  // Optional: restrict to a single private Telegram inbox channel ID (e.g. -1001234567890). Leave null to accept any channel where the bot is admin.
  ALLOWED_CHANNEL_ID: null,

  // Delivery mode:
  // - "webhook" (recommended on production): pushes directly to https://stock.solop.ir/api/channels/ingest
  // - "bale"    (great for local dev):       pushes directly to your Bale private inbox group with #src metadata
  MODE: "webhook",

  // --- For MODE: "webhook" ---
  INGEST_URL: "https://stock.solop.ir/api/channels/ingest",
  CHANNEL_INGEST_SECRET: "PASTE_SAME_SECRET_AS_SERVER_ENV",

  // --- For MODE: "bale" ---
  BALE_BOT_TOKEN: "",
  BALE_INBOX_CHAT_ID: "",
};
