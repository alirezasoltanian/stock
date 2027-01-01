import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { POST } from "./route";
import { ingestChannelItem } from "@/lib/channels/service";

vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        limit: async () => [{ id: "org-1" }],
        where: () => ({
          limit: async () => [{ userId: "user-1" }],
          orderBy: () => ({ limit: async () => [{ userId: "user-1" }] }),
        }),
      }),
    }),
  },
}));
vi.mock("@/lib/channels/extract", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/channels/extract")>();
  return {
    ...actual,
    extractChannelSignal: vi.fn<() => Promise<unknown>>(async () => ({
      kind: "analysis",
      symbols: ["فولاد"],
      primarySymbol: "فولاد",
      entryPriceRial: null,
      targetPriceRial: null,
      stopLossRial: null,
      summary: "تحلیل فولاد ثبت شد.",
    })),
  };
});
vi.mock("@/lib/channels/service", () => ({
  ingestChannelItem: vi.fn<() => Promise<unknown>>(async () => ({
    duplicate: false,
    item: { id: "item-1", primarySymbol: "فولاد" },
    sourceName: "کانال بنیادی کار",
    overlappingHoldings: [],
  })),
  makeDedupeKey: vi.fn<() => string>(() => "dedupe-1"),
}));
vi.mock("@/lib/market/sources", () => ({ liveSources: {} }));
vi.mock("@/lib/storage", () => ({
  fileStorage: () => ({ put: vi.fn<() => Promise<{ key: string }>>(async () => ({ key: "org-1/2026/12/file.jpg" })) }),
}));
vi.mock("@/lib/bale/link", () => ({ listWorkspaceBaleLinks: vi.fn<() => Promise<unknown[]>>(async () => []) }));

const prevSecret = process.env.CHANNEL_INGEST_SECRET;
const prevBale = process.env.BALE_BOT_TOKEN;

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.BALE_BOT_TOKEN;
});

afterEach(() => {
  if (prevSecret === undefined) delete process.env.CHANNEL_INGEST_SECRET;
  else process.env.CHANNEL_INGEST_SECRET = prevSecret;
  if (prevBale === undefined) delete process.env.BALE_BOT_TOKEN;
  else process.env.BALE_BOT_TOKEN = prevBale;
});

it("returns 503 when CHANNEL_INGEST_SECRET is not configured and 401 on wrong token", async () => {
  delete process.env.CHANNEL_INGEST_SECRET;
  const unconfigured = await POST(new Request("http://localhost/api/channels/ingest", { method: "POST", body: "{}" }));
  expect(unconfigured.status).toBe(503);

  process.env.CHANNEL_INGEST_SECRET = "super-secret-token";
  const unauthorized = await POST(
    new Request("http://localhost/api/channels/ingest", {
      method: "POST",
      headers: { authorization: "Bearer wrong-token" },
      body: JSON.stringify({ text: "سلام" }),
    }),
  );
  expect(unauthorized.status).toBe(401);
  expect(ingestChannelItem).not.toHaveBeenCalled();
});

it("ingests a Telegram Serverless payload with explicit source metadata", async () => {
  process.env.CHANNEL_INGEST_SECRET = "super-secret-token";
  const response = await POST(
    new Request("http://localhost/api/channels/ingest", {
      method: "POST",
      headers: { authorization: "Bearer super-secret-token", "content-type": "application/json" },
      body: JSON.stringify({
        dedupeKey: "tg:-100123456:42",
        text: "فولاد در محدوده جذابی قرار دارد.",
        source: {
          externalKey: "tg:-100123456",
          name: "کانال بنیادی کار",
          username: "bonyadi_kar",
          origin: "telegram_copy",
        },
      }),
    }),
  );
  expect(response.status).toBe(200);
  const json = (await response.json()) as { ok: boolean; sourceName: string; primarySymbol: string };
  expect(json.ok).toBe(true);
  expect(json.sourceName).toBe("کانال بنیادی کار");
  expect(json.primarySymbol).toBe("فولاد");
  expect(ingestChannelItem).toHaveBeenCalledTimes(1);
});
