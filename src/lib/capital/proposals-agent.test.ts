import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, organization, priceDaily } from "@/db/schema";
import { buildTools } from "@/lib/agent/tools";
import { replay } from "@/lib/ledger/engine";
import type { MarketSources } from "@/lib/market/sources";
import { createAccount, createBroker, createHolder, loadEvents, recordOpeningBalance } from "@/lib/portfolio/service";
import { approveProposal } from "@/lib/proposals/service";
import { createTestDb } from "@/test/db";

const PIAST = "333000";

const mockSources: MarketSources = {
  tsetmc: {
    search: async (q) => (q.includes("پیاست") ? [{ insCode: PIAST, symbol: "پیاست", name: "پیاست", market: "tse", active: true }] : []),
    info: async () => ({
      insCode: PIAST,
      symbol: "پیاست",
      name: "پیاست",
      isin: null,
      market: "tse",
      kind: "stock",
      boardCode: "N1",
      sectorName: "لاستیک",
      underlyingInsCode: null,
      strikeRial: null,
      expiresOn: null,
      contractSize: null,
    }),
    quote: async () => ({
      insCode: PIAST,
      tradeDate: "2026-06-01",
      closeRial: 10_000n,
      lastRial: 10_000n,
      yesterdayRial: 10_000n,
    }),
    history: async () => [],
    indexHistory: async () => [],
  },
  nobitex: { usdtRial: async () => 1_000_000n },
};

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const me = () => ({ db: testDb.db, organizationId: "org-ag-cap", userId: null });
let acc1: string;
let acc2: string;

const execTool = async (t: { execute?: (...args: never[]) => unknown }, input: unknown) =>
  (t.execute as (arg: unknown, opts: unknown) => Promise<unknown>)(input, { toolCallId: "t1", messages: [] });

beforeAll(async () => {
  testDb = await createTestDb();
  await testDb.db.insert(organization).values({ id: "org-ag-cap", name: "org-ag-cap", slug: "org-ag-cap", createdAt: new Date() });
  await testDb.db.insert(instrument).values({ insCode: PIAST, symbol: "پیاست", name: "پیاست", market: "tse", kind: "stock" });
  await testDb.db.insert(priceDaily).values({
    insCode: PIAST,
    tradeDate: "2026-06-01",
    closeRial: 10_000n,
    lastRial: 10_000n,
    yesterdayRial: 10_000n,
    verified: 1,
    fetchedAt: new Date("2026-06-01T12:00:00Z"),
  });
  const holder = await createHolder(me(), "خودم");
  const mofid = await createBroker(me(), "مفید");
  const agah = await createBroker(me(), "آگاه");
  acc1 = (await createAccount(me(), { holderId: holder.id, brokerId: mofid.id })).id;
  acc2 = (await createAccount(me(), { holderId: holder.id, brokerId: agah.id })).id;
  await recordOpeningBalance(me(), { accountId: acc1, date: "2026-01-01", cashRial: 0n, positions: [] });
  await recordOpeningBalance(me(), { accountId: acc2, date: "2026-01-01", cashRial: 0n, positions: [] });
}, 60_000);

afterAll(() => testDb.close());

describe("capital sources and transfers through proposals and assistant tools", () => {
  it("proposes allocated deposits, split trades, broker share transfers, and reports them via tools", async () => {
    const tools = buildTools(me(), mockSources);

    // 1. Propose and approve deposits for اجاره مغازه and حقوق
    const cashProp = (await execTool(tools.propose_cash_moves, {
      accountId: acc1,
      moves: [
        { kind: "deposit", amountRial: 300_000_000, date: "2026-01-02", allocations: [{ sourceName: "اجاره مغازه", amountRial: 300_000_000 }] },
        { kind: "deposit", amountRial: 200_000_000, date: "2026-01-02", allocations: [{ sourceName: "حقوق", amountRial: 200_000_000 }] },
      ],
    })) as { proposalId: string };
    await approveProposal(me(), mockSources, cashProp.proposalId);

    // 2. Propose and approve split buy of PIAST (30k rent + 20k salary)
    const tradeProp = (await execTool(tools.propose_trades, {
      accountId: acc1,
      trades: [
        {
          symbol: "پیاست",
          side: "buy",
          quantity: 50_000,
          priceRial: 10_000,
          date: "2026-01-03",
          allocations: [
            { sourceName: "اجاره مغازه", quantity: 30_000 },
            { sourceName: "حقوق", quantity: 20_000 },
          ],
        },
      ],
    })) as { proposalId: string };
    await approveProposal(me(), mockSources, tradeProp.proposalId);

    // 3. Propose and approve inter-broker share transfer of 10k salary shares to Agah
    const transferProp = (await execTool(tools.propose_transfer, {
      transferKind: "broker_share",
      fromAccountId: acc1,
      toAccountId: acc2,
      date: "2026-01-05",
      symbol: "پیاست",
      quantity: 10_000,
      allocations: [{ sourceName: "حقوق", quantity: 10_000 }],
      note: "تغییر کارگزار ناظر بخشی از سهم حقوق",
    })) as { proposalId: string };
    await approveProposal(me(), mockSources, transferProp.proposalId);

    // Verify Agah holds 10k PIAST
    const agahState = replay((await loadEvents(me(), [acc2])).map((e) => e.event));
    expect(agahState.positions.get(PIAST)?.quantity).toBe(10_000n);

    // 4. Verify list_capital_sources & capital_source_report tools
    const listed = (await execTool(tools.list_capital_sources, {})) as {
      registeredSources: { name: string }[];
      sources: { name: string; holdingsCount: number }[];
    };
    expect(listed.registeredSources.map((s) => s.name).toSorted()).toEqual(["اجاره مغازه", "حقوق"]);

    const report = (await execTool(tools.capital_source_report, { sourceName: "حقوق" })) as {
      name: string;
      byAccount: { account: string; holdings: { symbol: string; quantity: string }[] }[];
    };
    expect(report.name).toBe("حقوق");
    expect(report.byAccount).toHaveLength(2);
  });
});
