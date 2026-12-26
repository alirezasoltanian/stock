import { describe, expect, it } from "vitest";

import {
  appendTimeToNote,
  extractTimeFromNote,
  findTradeDuplicateMatches,
  normalizeTradeTime,
  summarizeDuplicateBatchWarning,
  type DuplicateCandidateTrade,
  type ExistingLedgerTrade,
} from "./duplicate-match";

const PYAZD = "32784604551756178";
const FSOJ = "56375665074210467";
const THMASKAN = "3863538898378476";

describe("trade time normalization and note helpers", () => {
  it("normalizes Persian and ASCII times and extracts time from notes", () => {
    expect(normalizeTradeTime("۱۰:۱۰:۵۷")).toBe("10:10:57");
    expect(normalizeTradeTime("9:04:42")).toBe("09:04:42");
    expect(normalizeTradeTime("09:03")).toBe("09:03");
    expect(normalizeTradeTime("25:99:00")).toBeNull();
    expect(extractTimeFromNote("ثبت ۴ معامله · ساعت ۰۹:۰۱:۵۴")).toBe("09:01:54");
    expect(extractTimeFromNote("ثبت ۴ معامله")).toBeNull();
  });

  it("appends time to note without duplicating an existing time", () => {
    expect(appendTimeToNote("", "10:10:57")).toBe("ساعت 10:10:57");
    expect(appendTimeToNote("ثبت از اسکرین‌شات", "09:04:42")).toBe("ثبت از اسکرین‌شات · ساعت 09:04:42");
    expect(appendTimeToNote("ساعت 09:04:42", "09:04:42")).toBe("ساعت 09:04:42");
  });
});

describe("findTradeDuplicateMatches", () => {
  it("flags an entire re-uploaded screenshot batch against ledger entries without recorded times", () => {
    const existing: ExistingLedgerTrade[] = [
      { id: "e1", side: "buy", date: "2026-12-21", insCode: PYAZD, quantity: 1000n, priceRial: 30450n, note: "ثبت ۴ معامله از اسکرین‌شات" },
      { id: "e2", side: "buy", date: "2026-12-21", insCode: FSOJ, quantity: 3000n, priceRial: 35680n, note: "ثبت ۴ معامله از اسکرین‌شات" },
      { id: "e3", side: "buy", date: "2026-12-21", insCode: PYAZD, quantity: 5000n, priceRial: 30450n, note: "ثبت ۴ معامله از اسکرین‌شات" },
      { id: "e4", side: "buy", date: "2026-12-21", insCode: PYAZD, quantity: 6000n, priceRial: 30450n, note: "ثبت ۴ معامله از اسکرین‌شات" },
    ];
    const candidates: DuplicateCandidateTrade[] = [
      { index: 0, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 1000n, priceRial: 30450n, executedTime: "10:10:57" },
      { index: 1, insCode: FSOJ, symbol: "فسوژ", side: "buy", date: "2026-12-21", quantity: 3000n, priceRial: 35680n, executedTime: "09:04:42" },
      { index: 2, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 5000n, priceRial: 30450n, executedTime: "09:03:03" },
      { index: 3, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 6000n, priceRial: 30450n, executedTime: "09:01:54" },
    ];

    const matches = findTradeDuplicateMatches(candidates, existing);
    expect(matches.size).toBe(4);
    expect([...matches.values()].every((m) => m.kind === "exact")).toBe(true);
    expect(summarizeDuplicateBatchWarning(matches, 4)).toMatch(/هر ۴ معامله/);
  });

  it("distinguishes same-day orders with different execution times while catching identical execution times", () => {
    const existing: ExistingLedgerTrade[] = [
      { id: "e1", side: "buy", date: "2026-12-21", insCode: PYAZD, quantity: 1000n, priceRial: 30450n, note: "ساعت 09:05:10" },
    ];
    const candidates: DuplicateCandidateTrade[] = [
      { index: 0, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 1000n, priceRial: 30450n, executedTime: "09:05:10" },
      { index: 1, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 1000n, priceRial: 30450n, executedTime: "11:20:00" },
    ];

    const matches = findTradeDuplicateMatches(candidates, existing);
    expect(matches.size).toBe(1);
    expect(matches.get(0)?.kind).toBe("exact_time");
    expect(matches.get(0)?.message).toMatch(/09:05:10/);
    expect(matches.has(1)).toBe(false);
  });

  it("consumes existing ledger rows 1-to-1 when a new batch has two identical rows and ledger only has one", () => {
    const existing: ExistingLedgerTrade[] = [
      { id: "e1", side: "buy", date: "2026-12-21", insCode: PYAZD, quantity: 1000n, priceRial: 30450n, note: null },
    ];
    const candidates: DuplicateCandidateTrade[] = [
      { index: 0, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 1000n, priceRial: 30450n },
      { index: 1, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 1000n, priceRial: 30450n },
    ];

    const matches = findTradeDuplicateMatches(candidates, existing);
    expect(matches.size).toBe(1);
    expect(matches.has(0)).toBe(true);
    expect(matches.has(1)).toBe(false);
  });

  it("catches nearby-date duplicates (e.g. chat default date vs real screenshot date within 5 days)", () => {
    const existing: ExistingLedgerTrade[] = [
      { id: "e1", side: "buy", date: "2026-12-18", insCode: THMASKAN, quantity: 40000n, priceRial: 5690n, note: "خرید ۴۰٬۰۰۰ ثمسکن" },
    ];
    const candidates: DuplicateCandidateTrade[] = [
      { index: 0, insCode: THMASKAN, symbol: "ثمسکن", side: "buy", date: "2026-12-16", quantity: 40000n, priceRial: 5690n },
      { index: 1, insCode: THMASKAN, symbol: "ثمسکن", side: "buy", date: "2026-12-01", quantity: 40000n, priceRial: 5690n },
    ];

    const matches = findTradeDuplicateMatches(candidates, existing);
    expect(matches.size).toBe(1);
    expect(matches.get(0)?.kind).toBe("nearby_date");
    expect(matches.get(0)?.message).toMatch(/۲ روز فاصله/);
    expect(matches.has(1)).toBe(false);
  });

  it("flags trades that already exist in another pending proposal for the same account", () => {
    const candidates: DuplicateCandidateTrade[] = [
      { index: 0, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 5000n, priceRial: 30450n },
    ];
    const matches = findTradeDuplicateMatches(candidates, [], [
      {
        proposalId: "p-other",
        title: "ثبت ۴ معامله از اسکرین‌شات",
        trades: [{ insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 5000n, priceRial: 30450n }],
      },
    ]);

    expect(matches.get(0)?.kind).toBe("pending_proposal");
    expect(matches.get(0)?.existingProposalId).toBe("p-other");
    expect(summarizeDuplicateBatchWarning(matches, 1)).toMatch(/پیشنهاد در انتظار/);
  });

  it("skips excluded candidate rows", () => {
    const existing: ExistingLedgerTrade[] = [
      { id: "e1", side: "buy", date: "2026-12-21", insCode: PYAZD, quantity: 1000n, priceRial: 30450n, note: null },
    ];
    const matches = findTradeDuplicateMatches(
      [{ index: 0, insCode: PYAZD, symbol: "پیزد", side: "buy", date: "2026-12-21", quantity: 1000n, priceRial: 30450n, excluded: true }],
      existing,
    );
    expect(matches.size).toBe(0);
  });
});
