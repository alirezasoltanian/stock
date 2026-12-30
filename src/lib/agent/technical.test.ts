import { it, expect } from "vitest";
import { createTestDb } from "@/test/db";
import { instrument, marketBarSync } from "@/db/schema";
import { syncBars } from "@/lib/market/bar-service";
import daily from "@/lib/market/fixtures/daily-folad.json";
import type { MarketSources } from "@/lib/market/sources";
import { buildTools } from "./tools";

it("exposes stored candle and period comparison through the shared deferred tool without network fallback", async () => {
  const { db, close } = await createTestDb();
  try {
    const code = "46348559193224090";
    await db.insert(instrument).values({ symbol: "فولاد", insCode: code, market: "tse", kind: "stock", name: "فولاد" });
    const tool = buildTools({ db, organizationId: "test", userId: null }, {} as MarketSources).technical_analysis;
    expect(tool.deferLoading).toBe(true);
    const read = () =>
      tool.execute!(
        {
          symbol: "فولاد",
          basis: "adjusted-close",
          sessions: 1,
          indicators: [
            { name: "SMA", version: 1, period: 10 },
            { name: "SMA", version: 1, period: 20 },
            { name: "RSI", version: 1, period: 14 },
          ],
        },
        { toolCallId: "test", messages: [], context: {} },
      );
    expect(await read()).toHaveProperty("error");
    await syncBars(db, code, new Date("2026-11-11T12:00Z"), {
      history: async () => JSON.stringify(daily),
      capital: async () => "{}",
      dividends: async () => "{}",
    });
    const result = await read();
    expect(result).toMatchObject({
      basis: "adjusted-close",
      samples: 30,
      asOf: "2026-11-11",
      candles: [{ close: 4950 }],
      indicators: [{ period: 10 }, { period: 20 }, { period: 14, minimum: 15, warning: "حساس به طول سابقه" }],
    });
    await db.update(marketBarSync).set({ complete: false });
    expect(await read()).toHaveProperty("error");
  } finally {
    await close();
  }
}, 60000);
