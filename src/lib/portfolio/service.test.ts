import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, organization } from "@/db/schema";
import { replay } from "@/lib/ledger/engine";
import { createTestDb } from "@/test/db";

import {
  LedgerRejectedError,
  createAccount,
  createBroker,
  createHolder,
  createPortfolio,
  listPortfolios,
  loadEvents,
  recordOpeningBalance,
  recordTrade,
  reverseEntry,
} from "./service";

const FOLAD = "46348559193224090";
let ctx: Awaited<ReturnType<typeof createTestDb>>;
const me = () => ({ db: ctx.db, organizationId: "org-a", userId: null });
const other = () => ({ db: ctx.db, organizationId: "org-b", userId: null });
let accountId: string;

beforeAll(async () => {
  ctx = await createTestDb();
  for (const id of ["org-a", "org-b"]) {
    await ctx.db.insert(organization).values({ id, name: id, slug: id, createdAt: new Date() });
  }
  await ctx.db.insert(instrument).values({ insCode: FOLAD, symbol: "فولاد", name: "فولاد", market: "tse", kind: "stock" });
  const holder = await createHolder(me(), "خودم");
  const broker = await createBroker(me(), "مفید");
  accountId = (await createAccount(me(), { holderId: holder.id, brokerId: broker.id })).id;
}, 60_000);
afterAll(() => ctx.close());

const state = async () => replay((await loadEvents(me(), [accountId])).map((entry) => entry.event));

describe("recording to the ledger", () => {
  it("records an opening balance once", async () => {
    await recordOpeningBalance(me(), {
      accountId,
      date: "2026-11-01",
      cashRial: 10_000_000n,
      positions: [{ insCode: FOLAD, quantity: 1000n, avgPriceRial: 4000n }],
    });
    const s = await state();
    expect(s.positions.get(FOLAD)).toEqual({ quantity: 1000n, costRial: 4_000_000n });
    expect(s.cashRial).toBe(10_000_000n);

    await expect(
      recordOpeningBalance(me(), { accountId, date: "2026-11-02", cashRial: 1n, positions: [] }),
    ).rejects.toThrow(/opening balance/i);
  });

  it("computes the fee and tax from the schedule when they are not given", async () => {
    const entry = await recordTrade(me(), {
      accountId,
      side: "sell",
      insCode: FOLAD,
      date: "2026-11-05",
      quantity: 100n,
      priceRial: 10_000n,
    });
    // 1,000,000 rial sale on TSE: fee 0.38%, tax 0.5%.
    expect(entry.feeRial).toBe(3_800n);
    expect(entry.taxRial).toBe(5_000n);
  });

  it("rejects a sale of more than is held and writes nothing", async () => {
    const before = await loadEvents(me(), [accountId]);
    await expect(
      recordTrade(me(), { accountId, side: "sell", insCode: FOLAD, date: "2026-11-06", quantity: 5000n, priceRial: 1n, feeRial: 0n, taxRial: 0n }),
    ).rejects.toBeInstanceOf(LedgerRejectedError);
    expect(await loadEvents(me(), [accountId])).toHaveLength(before.length);
  });

  it("undoes an entry by recording a reversal", async () => {
    const buy = await recordTrade(me(), { accountId, side: "buy", insCode: FOLAD, date: "2026-11-07", quantity: 50n, priceRial: 5000n, feeRial: 0n });
    const before = (await state()).positions.get(FOLAD)!.quantity;
    await reverseEntry(me(), buy.id);
    expect((await state()).positions.get(FOLAD)!.quantity).toBe(before - 50n);
    await expect(reverseEntry(me(), buy.id)).rejects.toBeInstanceOf(LedgerRejectedError);
  });
});

describe("workspace boundaries", () => {
  it("does not let another workspace read or write this account", async () => {
    expect(await loadEvents(other(), [accountId])).toEqual([]);
    await expect(
      recordTrade(other(), { accountId, side: "buy", insCode: FOLAD, date: "2026-11-08", quantity: 1n, priceRial: 1n, feeRial: 0n }),
    ).rejects.toThrow(/account/i);
  });

  it("groups accounts into portfolios", async () => {
    await createPortfolio(me(), { name: "همه", accountIds: [accountId] });
    await expect(createPortfolio(other(), { name: "x", accountIds: [accountId] })).rejects.toThrow(/account/i);
    expect(await listPortfolios(me())).toEqual([expect.objectContaining({ name: "همه", accountIds: [accountId] })]);
  });
});
