import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, organization, proposal, user } from "@/db/schema";
import { replay } from "@/lib/ledger/engine";
import type { MarketSources } from "@/lib/market/sources";
import { LedgerRejectedError, createAccount, createBroker, createHolder, loadEntries, loadEvents } from "@/lib/portfolio/service";
import { createTestDb } from "@/test/db";

import { creditEntitlement, dismissEntitlement, listEntitlements } from "./entitlements";
import {
  ProposalNotPendingError,
  approveProposal,
  createCashMoveProposal,
  createOpeningImportProposal,
  createTradeImportProposal,
  expireProposals,
  getProposal,
  rejectProposal,
  summarizeProposalRow,
  updateCashMove,
  updateOpeningImport,
  updateTradeImport,
} from "./service";

const SHABANDAR = "1111";
const TAPICO = "2222";
const TAPICO_RIGHTS = "2223";
const TWIN_A = "3331";
const TWIN_B = "3332";

const sources = {
  tsetmc: {
    search: async (query: string) =>
      ({
        شبندر: [{ insCode: SHABANDAR, symbol: "شبندر", name: "پالایش نفت بندرعباس", market: "tse" }],
        تاصیکو: [{ insCode: TAPICO, symbol: "تاصیکو", name: "تامین سرمایه", market: "tse" }],
        تاصیکوح: [{ insCode: TAPICO_RIGHTS, symbol: "تاصیکوح", name: "ح . تامین سرمایه", market: "tse" }],
        دوقلو: [
          { insCode: TWIN_A, symbol: "دوقلو", name: "دوقلو یک", market: "tse" },
          { insCode: TWIN_B, symbol: "دوقلو", name: "دوقلو دو", market: "ifb" },
        ],
      })[query] ?? [],
    quote: async (insCode: string) => ({ tradeDate: "2026-11-11", closeRial: insCode === SHABANDAR ? 12_000n : 1n, lastRial: 1n, yesterdayRial: 1n }),
    info: async (insCode: string) => ({
      insCode,
      symbol: { [SHABANDAR]: "شبندر", [TAPICO]: "تاصیکو", [TAPICO_RIGHTS]: "تاصیکوح", [TWIN_A]: "دوقلو", [TWIN_B]: "دوقلو" }[insCode] ?? insCode,
      name: insCode,
      isin: null,
      market: "tse",
      kind: insCode === TAPICO_RIGHTS ? "right" : "stock",
      boardCode: null,
      sectorName: null,
      strikeRial: null,
      expiresOn: null,
      contractSize: null,
    }),
  },
} as unknown as MarketSources;

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });
let accountId: string;

const rows = [
  { symbol: "شبندر", description: "پالایش نفت بندرعباس", quantity: 1000n, avgPriceRial: 9188n, costRial: 9_187_839n, pendingBonus: 0n, pendingRights: 0n },
  { symbol: "تاصیکو", description: "تامین سرمایه", quantity: 500n, avgPriceRial: 23641n, costRial: 11_820_650n, pendingBonus: 20n, pendingRights: 120n },
  { symbol: "دوقلو", description: "", quantity: 10n, avgPriceRial: 100n, costRial: 1000n, pendingBonus: 0n, pendingRights: 0n },
  { symbol: "ناشناس", description: "", quantity: 5n, avgPriceRial: 100n, costRial: 500n, pendingBonus: 0n, pendingRights: 0n },
];

async function freshAccount(label: string) {
  const holder = await createHolder(ws(), label);
  const broker = await createBroker(ws(), "مفید");
  return (await createAccount(ws(), { holderId: holder.id, brokerId: broker.id, label })).id;
}

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
  accountId = await freshAccount("اصلی");
}, 60_000);
afterAll(() => ctx.close());

const newProposal = (account = accountId, now = new Date()) =>
  createOpeningImportProposal(ws(), sources, { accountId: account, source: "mofid_excel", date: "2026-11-13", cashRial: null, rows, now });

describe("building an import proposal", () => {
  it("matches symbols to instruments and lists what still needs a decision", async () => {
    const { id } = await newProposal();
    const item = await getProposal(ws(), id);
    expect(item.status).toBe("pending");
    if (item.kind !== "opening_import") throw new Error("expected opening_import");
    const { payload } = item;
    expect(payload.positions.map((p) => [p.symbol, p.status, p.insCode])).toEqual([
      ["شبندر", "resolved", SHABANDAR],
      ["تاصیکو", "resolved", TAPICO],
      ["دوقلو", "ambiguous", TWIN_A],
      ["ناشناس", "unresolved", null],
    ]);
    expect(payload.positions[0].costRial).toBe(9_187_839n);
    expect(payload.entitlements).toEqual([
      { symbol: "تاصیکو", insCode: TAPICO, kind: "bonus_shares", quantity: 20n },
      { symbol: "تاصیکو", insCode: TAPICO, kind: "rights", quantity: 120n },
    ]);
  });

  it("will not apply while a symbol is unresolved", async () => {
    const { id } = await newProposal();
    await expect(approveProposal(ws(), sources, id)).rejects.toThrow(/ناشناس/);
    expect((await getProposal(ws(), id)).status).toBe("pending");
  });
});

describe("checking a row against the value the broker showed", () => {
  it("asks for confirmation when quantity x close is far from the broker's value", async () => {
    const { id } = await createOpeningImportProposal(ws(), sources, {
      accountId,
      source: "screenshot",
      date: "2026-11-13",
      cashRial: null,
      rows: [
        // 1000 x 12,000 = 12M; a broker value of 11.9M is within sale costs.
        { ...rows[0], valueRial: 11_900_000n },
        // The same instrument claimed at 50M cannot be right.
        { ...rows[0], valueRial: 50_000_000n },
      ],
    });
    const item = await getProposal(ws(), id);
    if (item.kind !== "opening_import") throw new Error("expected opening_import");
    const { payload } = item;
    expect(payload.positions[0]).toMatchObject({ status: "resolved", checkWarning: null });
    expect(payload.positions[1].status).toBe("ambiguous");
    expect(payload.positions[1].checkWarning).toMatch(/ارزش/);
  });

  it("accepts a look-alike spelling on its own when the broker's value confirms the instrument", async () => {
    const { id } = await createOpeningImportProposal(ws(), sources, {
      accountId,
      source: "screenshot",
      date: "2026-11-13",
      cashRial: null,
      // Read as شبندز instead of شبندر; 1000 x 12,000 matches the 11.9M the broker showed.
      rows: [
        { ...rows[0], symbol: "شبندز", valueRial: 11_900_000n },
        { ...rows[0], symbol: "شبندز", valueRial: null as unknown as bigint },
      ],
    });
    const item = await getProposal(ws(), id);
    if (item.kind !== "opening_import") throw new Error("expected opening_import");
    const { payload } = item;
    expect(payload.positions[0]).toMatchObject({ status: "resolved", insCode: SHABANDAR });
    // Without a broker value there is nothing to confirm it, so it stays a suggestion.
    expect(payload.positions[1]).toMatchObject({ status: "ambiguous", insCode: SHABANDAR });
  });
});

describe("applying an import", () => {
  it("records the opening balance with exact costs and the pending entitlements, once", async () => {
    const { id } = await newProposal();
    await updateOpeningImport(ws(), id, {
      cashRial: 602_488_143n,
      positions: [
        { index: 2, insCode: TWIN_B },
        { index: 3, excluded: true },
      ],
    });

    const results = await Promise.allSettled([approveProposal(ws(), sources, id), approveProposal(ws(), sources, id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(ProposalNotPendingError);

    const state = replay((await loadEvents(ws(), [accountId])).map((entry) => entry.event));
    expect(state.cashRial).toBe(602_488_143n);
    expect(state.positions.get(SHABANDAR)).toEqual({ quantity: 1000n, costRial: 9_187_839n });
    expect(state.positions.get(TWIN_B)).toEqual({ quantity: 10n, costRial: 1000n });
    expect(state.positions.size).toBe(3);
    expect((await getProposal(ws(), id)).status).toBe("applied");
    expect((await listEntitlements(ws(), [accountId])).map((e) => [e.kind, e.quantity, e.status])).toEqual([
      ["bonus_shares", 20n, "pending"],
      ["rights", 120n, "pending"],
    ]);
  });

  it("fails cleanly, writing nothing, when the account already has an opening balance", async () => {
    const { id } = await newProposal();
    await updateOpeningImport(ws(), id, { positions: [{ index: 3, excluded: true }] });
    const before = await loadEvents(ws(), [accountId]);
    await expect(approveProposal(ws(), sources, id)).rejects.toThrow(/opening balance/);
    expect(await loadEvents(ws(), [accountId])).toHaveLength(before.length);
    expect((await getProposal(ws(), id)).status).toBe("failed");
  });

  it("cannot apply a rejected or expired proposal", async () => {
    const other = await freshAccount("دوم");
    const rejected = await newProposal(other);
    await rejectProposal(ws(), rejected.id);
    await expect(approveProposal(ws(), sources, rejected.id)).rejects.toBeInstanceOf(ProposalNotPendingError);

    const old = await newProposal(other, new Date("2026-11-10T00:00:00Z"));
    expect(await expireProposals(ctx.db, new Date("2026-11-13T00:00:00Z"))).toBeGreaterThanOrEqual(1);
    await expect(approveProposal(ws(), sources, old.id)).rejects.toBeInstanceOf(ProposalNotPendingError);
  });

  it("is not visible to another workspace", async () => {
    const { id } = await newProposal();
    await expect(getProposal({ ...ws(), organizationId: "other" }, id)).rejects.toThrow(/not found/i);
    const [row] = await ctx.db.select().from(proposal).where(eq(proposal.id, id));
    expect(row.organizationId).toBe("org");
  });
});

describe("pending entitlements", () => {
  it("adds bonus shares to the holding at zero cost when credited, and only once", async () => {
    const [bonus] = await listEntitlements(ws(), [accountId]);
    await creditEntitlement(ws(), sources, bonus.id, "2026-11-20");
    await expect(creditEntitlement(ws(), sources, bonus.id, "2026-11-20")).rejects.toThrow(/pending/);
    const state = replay((await loadEvents(ws(), [accountId])).map((entry) => entry.event));
    expect(state.positions.get(TAPICO)).toEqual({ quantity: 520n, costRial: 11_820_650n });
  });

  it("credits rights as the separate rights instrument", async () => {
    const [rights] = (await listEntitlements(ws(), [accountId])).filter((e) => e.status === "pending");
    await creditEntitlement(ws(), sources, rights.id, "2026-11-21");
    const state = replay((await loadEvents(ws(), [accountId])).map((entry) => entry.event));
    expect(state.positions.get(TAPICO_RIGHTS)).toEqual({ quantity: 120n, costRial: 0n });
    expect((await ctx.db.select().from(instrument).where(eq(instrument.insCode, TAPICO_RIGHTS)))[0].kind).toBe("right");
  });

  it("can be dismissed without touching the ledger", async () => {
    const other = await freshAccount("سوم");
    const { id } = await newProposal(other);
    await updateOpeningImport(ws(), id, { positions: [{ index: 2, insCode: TWIN_A }, { index: 3, excluded: true }] });
    await approveProposal(ws(), sources, id);
    const before = await loadEvents(ws(), [other]);
    const [first] = await listEntitlements(ws(), [other]);
    await dismissEntitlement(ws(), first.id);
    expect(await loadEvents(ws(), [other])).toHaveLength(before.length);
    expect((await listEntitlements(ws(), [other])).find((e) => e.id === first.id)?.status).toBe("dismissed");
  });
});

describe("trade import proposals", () => {
  it("resolves symbols and warns when a trade price is far from the latest close (e.g. toman vs rial)", async () => {
    const { id } = await createTradeImportProposal(ws(), sources, {
      accountId,
      source: "screenshot",
      trades: [
        // SHABANDAR close is 12,000 rial -> 12,200 is normal, 1,200 looks like toman.
        { symbol: "شبندر", side: "buy", date: "2026-11-15", quantity: 200n, priceRial: 12_200n },
        { symbol: "شبندر", side: "sell", date: "2026-11-15", quantity: 100n, priceRial: 1_200n },
        { symbol: "ناشناس", side: "buy", date: "2026-11-15", quantity: 50n, priceRial: 5_000n },
      ],
    });
    const item = await getProposal(ws(), id);
    expect(item.kind).toBe("trade_import");
    if (item.kind !== "trade_import") throw new Error("expected trade_import");
    expect(item.payload.trades[0]).toMatchObject({ status: "resolved", insCode: SHABANDAR, checkWarning: null });
    expect(item.payload.trades[1].status).toBe("ambiguous");
    expect(item.payload.trades[1].checkWarning).toMatch(/ریال|پایانی/);
    expect(item.payload.trades[2]).toMatchObject({ status: "unresolved", insCode: null });
  });

  it("edits a pending trade proposal and records included trades atomically on approval, once", async () => {
    const before = replay((await loadEvents(ws(), [accountId])).map((entry) => entry.event));
    const beforeShabandar = before.positions.get(SHABANDAR)!.quantity;

    const { id } = await createTradeImportProposal(ws(), sources, {
      accountId,
      source: "screenshot",
      trades: [
        { symbol: "شبندر", side: "buy", date: "2026-11-22", quantity: 200n, priceRial: 12_000n, feeRial: 9_000n },
        { symbol: "شبندر", side: "sell", date: "2026-11-23", quantity: 50n, priceRial: 12_500n, feeRial: 2_300n, taxRial: 3_125n },
        { symbol: "ناشناس", side: "buy", date: "2026-11-23", quantity: 10n, priceRial: 1_000n },
      ],
    });
    await updateTradeImport(ws(), id, {
      trades: [
        { index: 0, quantity: 300n, strategyTags: ["نوسان‌گیری"] },
        { index: 2, excluded: true },
      ],
    });

    const results = await Promise.allSettled([approveProposal(ws(), sources, id), approveProposal(ws(), sources, id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(ProposalNotPendingError);

    const after = replay((await loadEvents(ws(), [accountId])).map((entry) => entry.event));
    // +300 bought - 50 sold = +250 net shares.
    expect(after.positions.get(SHABANDAR)?.quantity).toBe(beforeShabandar + 250n);
    expect((await getProposal(ws(), id)).status).toBe("applied");
  });

  it("rolls back all trades and marks failed if any included trade oversells the holding", async () => {
    const before = await loadEvents(ws(), [accountId]);
    const { id } = await createTradeImportProposal(ws(), sources, {
      accountId,
      source: "agent",
      trades: [
        { symbol: "شبندر", side: "buy", date: "2026-11-24", quantity: 10n, priceRial: 12_000n },
        { symbol: "شبندر", side: "sell", date: "2026-11-24", quantity: 999_999n, priceRial: 12_000n },
      ],
    });
    await expect(approveProposal(ws(), sources, id)).rejects.toThrow(LedgerRejectedError);
    expect(await loadEvents(ws(), [accountId])).toHaveLength(before.length);
    expect((await getProposal(ws(), id)).status).toBe("failed");
  });

  it("flags duplicate trades against existing ledger entries, preserves execution time in note, and disables quick approve", async () => {
    const first = await createTradeImportProposal(ws(), sources, {
      accountId,
      source: "screenshot",
      trades: [
        { symbol: "شبندر", side: "buy", date: "2026-11-28", executedTime: "10:10:57", quantity: 150n, priceRial: 12_100n },
      ],
    });
    await approveProposal(ws(), sources, first.id);

    const ledger = await loadEntries(ws(), [accountId]);
    const recorded = ledger.find((e) => e.kind === "buy" && e.occurredOn === "2026-11-28" && e.quantity === 150n);
    expect(recorded?.note).toContain("ساعت 10:10:57");

    const duplicate = await createTradeImportProposal(ws(), sources, {
      accountId,
      source: "screenshot",
      trades: [
        { symbol: "شبندر", side: "buy", date: "2026-11-28", executedTime: "10:10:57", quantity: 150n, priceRial: 12_100n },
      ],
    });
    const item = await getProposal(ws(), duplicate.id);
    if (item.kind !== "trade_import") throw new Error("expected trade_import");
    expect(item.payload.trades[0].duplicateWarning).toMatch(/تکراری/);
    expect(item.payload.trades[0].duplicateWarning).toContain("10:10:57");
    expect(item.payload.warnings[0]).toMatch(/تکراری/);

    const summary = summarizeProposalRow(duplicate);
    expect(summary.canQuickApprove).toBe(false);
    expect(summary.reviewHint).toMatch(/تکراری/);

    // Editing the trade to a different quantity clears the duplicate warning.
    await updateTradeImport(ws(), duplicate.id, { trades: [{ index: 0, quantity: 250n }] });
    const edited = await getProposal(ws(), duplicate.id);
    if (edited.kind !== "trade_import") throw new Error("expected trade_import");
    expect(edited.payload.trades[0].duplicateWarning).toBeNull();
    expect(edited.payload.warnings).toEqual([]);
  });
});

describe("cash move proposals", () => {
  it("edits a pending cash move proposal and records included moves with tags and notes once", async () => {
    const before = replay((await loadEvents(ws(), [accountId])).map((entry) => entry.event));
    const { id } = await createCashMoveProposal(ws(), {
      accountId,
      source: "agent",
      moves: [
        { kind: "deposit", date: "2026-11-25", amountRial: 1_020_000_000n, strategyTags: ["رهن-مغازه"], note: "پول رهن مغازه" },
        { kind: "withdrawal", date: "2026-11-25", amountRial: 50_000_000n, note: "اشتباه" },
      ],
    });
    const pending = await getProposal(ws(), id);
    expect(pending.kind).toBe("cash_move");
    expect(pending.status).toBe("pending");

    await updateCashMove(ws(), id, {
      moves: [
        { index: 0, note: "پول رهن مغازه - اصلاح‌شده" },
        { index: 1, excluded: true },
      ],
    });

    const results = await Promise.allSettled([approveProposal(ws(), sources, id), approveProposal(ws(), sources, id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(ProposalNotPendingError);

    const after = replay((await loadEvents(ws(), [accountId])).map((entry) => entry.event));
    expect(after.cashRial).toBe(before.cashRial + 1_020_000_000n);
    const entries = await loadEntries(ws(), [accountId]);
    const deposit = entries.find((entry) => entry.kind === "deposit" && entry.amountRial === 1_020_000_000n);
    expect(deposit).toMatchObject({
      strategyTags: ["رهن-مغازه"],
      note: "پول رهن مغازه - اصلاح‌شده",
      source: "proposal",
    });
    expect((await getProposal(ws(), id)).status).toBe("applied");
  });

  it("summarizes proposals for quick approval vs review", () => {
    const now = new Date("2026-12-17T10:00:00Z");
    const expiresAt = new Date("2026-12-18T10:00:00Z");
    const accId = "11111111-1111-4111-8111-111111111111";

    const cleanCash = summarizeProposalRow({
      id: "p1",
      kind: "cash_move",
      title: "واریز ۱۰۲٬۰۰۰٬۰۰۰ تومان",
      status: "pending",
      payload: {
        accountId: accId,
        source: "agent",
        moves: [{ kind: "deposit", date: "2026-12-16", amountRial: "1020000000", strategyTags: [], note: "", excluded: false }],
        warnings: [],
      },
      createdAt: now,
      expiresAt,
    });
    expect(cleanCash.canQuickApprove).toBe(true);
    expect(cleanCash.accountId).toBe(accId);
    expect(cleanCash.reviewHint).toBeNull();

    const warnedTrade = summarizeProposalRow({
      id: "p2",
      kind: "trade_import",
      title: "خرید ۴۰٬۰۰۰ ثمسکن",
      status: "pending",
      payload: {
        accountId: accId,
        source: "agent",
        trades: [
          {
            symbol: "ثمسکن",
            status: "resolved",
            insCode: "9999",
            name: "سرمایه گذاری مسکن",
            candidates: [],
            side: "buy",
            date: "2026-12-16",
            quantity: "40000",
            priceRial: "5000",
            feeRial: null,
            taxRial: null,
            strategyTags: [],
            note: "",
            checkWarning: "قیمت با پایانی اختلاف دارد",
            excluded: false,
          },
        ],
        warnings: [],
      },
      createdAt: now,
      expiresAt,
    });
    expect(warnedTrade.canQuickApprove).toBe(false);
    expect(warnedTrade.reviewHint).toBe("دارای هشدار پیش از ثبت");

    const opening = summarizeProposalRow({
      id: "p3",
      kind: "opening_import",
      title: "تراز افتتاحیه",
      status: "pending",
      payload: {
        accountId: accId,
        source: "mofid_excel",
        date: "2026-12-16",
        cashRial: null,
        positions: [],
        entitlements: [],
        expectedTotalValueRial: null,
        warnings: [],
      },
      createdAt: now,
      expiresAt,
    });
    expect(opening.canQuickApprove).toBe(false);
    expect(opening.reviewHint).toBeNull();
  });

  it("preserves default-excluded rows and warnings for Agah Excel opening imports", async () => {
    const agahAcc = await freshAccount("آگاه-تست");
    const created = await createOpeningImportProposal(ws(), sources, {
      accountId: agahAcc,
      source: "agah_excel",
      date: "2026-12-28",
      cashRial: 0n,
      rows: [
        {
          symbol: "شبندر",
          description: "پالایش نفت بندرعباس",
          quantity: 1000n,
          avgPriceRial: 9000n,
          costRial: 9_000_000n,
          valueRial: 11_900_000n,
          excluded: false,
        },
        {
          symbol: "تاصیکوح",
          description: "ح. تامین سرمایه",
          quantity: 500n,
          avgPriceRial: 2000n,
          costRial: 1_000_000n,
          valueRial: 0n,
          excluded: true,
          warning: "تعداد سپرده‌گذاری این نماد در فایل آگاه صفر است؛ به‌طور پیش‌فرض کنار گذاشته شد.",
        },
      ],
    });
    expect(created.title).toContain("خروجی اکسل آگاه");
    const loaded = await getProposal(ws(), created.id);
    if (loaded.kind !== "opening_import") throw new Error("expected opening_import");
    expect(loaded.payload.source).toBe("agah_excel");
    expect(loaded.payload.positions[0]).toMatchObject({ symbol: "شبندر", status: "resolved", excluded: false });
    expect(loaded.payload.positions[1]).toMatchObject({ symbol: "تاصیکوح", status: "resolved", excluded: true });
    expect(loaded.payload.positions[1].checkWarning).toContain("سپرده‌گذاری");

    await approveProposal(ws(), sources, created.id);
    const state = replay((await loadEvents(ws(), [agahAcc])).map((e) => e.event));
    expect(state.positions.get(SHABANDAR)?.quantity).toBe(1000n);
    expect(state.positions.has(TAPICO_RIGHTS)).toBe(false);
  });
});
