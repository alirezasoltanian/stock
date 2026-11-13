import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { averagePriceRial, replay, type LedgerEvent } from "./engine";

const FOLAD = "46348559193224090";
const SHASTA = "2400322364771558";

let n = 0;
const id = () => `e${++n}`;

describe("replaying a ledger", () => {
  it("starts from the opening balance", () => {
    const { positions, cashRial, problems } = replay([
      { id: id(), kind: "opening_position", insCode: FOLAD, quantity: 1000n, priceRial: 5000n },
      { id: id(), kind: "opening_cash", amountRial: 2_000_000n },
    ]);
    expect(problems).toEqual([]);
    expect(positions.get(FOLAD)).toEqual({ quantity: 1000n, costRial: 5_000_000n });
    expect(cashRial).toBe(2_000_000n);
  });

  it("keeps the exact total cost of an opening position when the broker's average has decimals", () => {
    const { positions } = replay([
      { id: id(), kind: "opening_position", insCode: FOLAD, quantity: 31_062n, priceRial: 9188n, costRial: 285_391_655n },
    ]);
    expect(positions.get(FOLAD)).toEqual({ quantity: 31_062n, costRial: 285_391_655n });
  });

  it("adds the buy fee to the cost basis and takes the total from cash", () => {
    const { positions, cashRial } = replay([
      { id: id(), kind: "opening_cash", amountRial: 10_000_000n },
      { id: id(), kind: "buy", insCode: FOLAD, quantity: 1000n, priceRial: 5000n, feeRial: 18_560n },
    ]);
    expect(positions.get(FOLAD)).toEqual({ quantity: 1000n, costRial: 5_018_560n });
    expect(cashRial).toBe(10_000_000n - 5_018_560n);
  });

  it("keeps a weighted average across buys, like the broker does", () => {
    const { positions } = replay([
      { id: id(), kind: "buy", insCode: FOLAD, quantity: 1000n, priceRial: 4000n, feeRial: 0n },
      { id: id(), kind: "buy", insCode: FOLAD, quantity: 3000n, priceRial: 6000n, feeRial: 0n },
    ]);
    expect(averagePriceRial(positions.get(FOLAD)!)).toBe(5500n);
  });

  it("realizes profit on a sale against the average cost and leaves the average unchanged", () => {
    const { positions, cashRial, realizedPnlRial } = replay([
      { id: id(), kind: "opening_position", insCode: FOLAD, quantity: 1000n, priceRial: 5000n },
      { id: id(), kind: "sell", insCode: FOLAD, quantity: 400n, priceRial: 6000n, feeRial: 9_120n, taxRial: 12_000n },
    ]);
    expect(positions.get(FOLAD)).toEqual({ quantity: 600n, costRial: 3_000_000n });
    expect(cashRial).toBe(2_400_000n - 9_120n - 12_000n);
    expect(realizedPnlRial).toBe(2_400_000n - 9_120n - 12_000n - 2_000_000n);
  });

  it("drops a position once it is fully sold", () => {
    const { positions } = replay([
      { id: id(), kind: "opening_position", insCode: FOLAD, quantity: 10n, priceRial: 3n },
      { id: id(), kind: "sell", insCode: FOLAD, quantity: 10n, priceRial: 5n, feeRial: 0n, taxRial: 0n },
    ]);
    expect(positions.has(FOLAD)).toBe(false);
  });

  it("lowers the average price when bonus shares arrive from a capital increase", () => {
    const { positions } = replay([
      { id: id(), kind: "opening_position", insCode: FOLAD, quantity: 1000n, priceRial: 5000n },
      { id: id(), kind: "bonus_issue", insCode: FOLAD, quantity: 1000n },
    ]);
    expect(positions.get(FOLAD)).toEqual({ quantity: 2000n, costRial: 5_000_000n });
    expect(averagePriceRial(positions.get(FOLAD)!)).toBe(2500n);
  });

  it("moves cash for deposits, withdrawals and dividends", () => {
    const { cashRial } = replay([
      { id: id(), kind: "deposit", amountRial: 1000n },
      { id: id(), kind: "withdrawal", amountRial: 300n },
      { id: id(), kind: "dividend", insCode: FOLAD, amountRial: 50n },
    ]);
    expect(cashRial).toBe(750n);
  });

  it("flags selling more than is held instead of going negative", () => {
    const sell: LedgerEvent = { id: "oversell", kind: "sell", insCode: SHASTA, quantity: 5n, priceRial: 1n, feeRial: 0n, taxRial: 0n };
    const { positions, problems } = replay([
      { id: id(), kind: "opening_position", insCode: SHASTA, quantity: 3n, priceRial: 1n },
      sell,
    ]);
    expect(problems).toEqual([{ entryId: "oversell", code: "insufficient_quantity" }]);
    expect(positions.get(SHASTA)?.quantity).toBe(3n);
  });

  it("flags a reversal that points at an unknown or already-reversed entry", () => {
    const { problems } = replay([
      { id: "a", kind: "deposit", amountRial: 10n },
      { id: "r1", kind: "reversal", reversesEntryId: "a" },
      { id: "r2", kind: "reversal", reversesEntryId: "a" },
      { id: "r3", kind: "reversal", reversesEntryId: "missing" },
      { id: "r4", kind: "reversal", reversesEntryId: "r1" },
    ]);
    expect(problems).toEqual([
      { entryId: "r2", code: "already_reversed" },
      { entryId: "r3", code: "reversal_target_missing" },
      { entryId: "r4", code: "cannot_reverse_reversal" },
    ]);
  });
});

// ---------- Properties ----------

const insCodeArb = fc.constantFrom(FOLAD, SHASTA);
const qty = fc.bigInt({ min: 1n, max: 1_000_000n });
const price = fc.bigInt({ min: 1n, max: 500_000n });
const money = fc.bigInt({ min: 0n, max: 50_000_000n });

const eventArb: fc.Arbitrary<Omit<LedgerEvent, "id">> = fc.oneof(
  fc.record({ kind: fc.constant("opening_position" as const), insCode: insCodeArb, quantity: qty, priceRial: price }),
  fc.record({ kind: fc.constant("opening_cash" as const), amountRial: money }),
  fc.record({ kind: fc.constant("buy" as const), insCode: insCodeArb, quantity: qty, priceRial: price, feeRial: money }),
  fc.record({
    kind: fc.constant("sell" as const),
    insCode: insCodeArb,
    quantity: qty,
    priceRial: price,
    feeRial: money,
    taxRial: money,
  }),
  fc.record({ kind: fc.constant("deposit" as const), amountRial: money }),
  fc.record({ kind: fc.constant("withdrawal" as const), amountRial: money }),
  fc.record({ kind: fc.constant("dividend" as const), insCode: insCodeArb, amountRial: money }),
  fc.record({ kind: fc.constant("bonus_issue" as const), insCode: insCodeArb, quantity: qty }),
) as fc.Arbitrary<Omit<LedgerEvent, "id">>;

const ledgerArb = fc
  .array(eventArb, { maxLength: 40 })
  .map((events) => events.map((event, i) => ({ ...event, id: `p${i}` }) as LedgerEvent));

const comparable = (result: ReturnType<typeof replay>) => ({
  positions: [...result.positions.entries()].toSorted(([a], [b]) => a.localeCompare(b)),
  cashRial: result.cashRial,
  realizedPnlRial: result.realizedPnlRial,
});

describe("ledger invariants", () => {
  it("never holds a negative or zero quantity, and never has negative cost", () => {
    fc.assert(
      fc.property(ledgerArb, (events) => {
        for (const position of replay(events).positions.values()) {
          expect(position.quantity > 0n).toBe(true);
          expect(position.costRial >= 0n).toBe(true);
        }
      }),
    );
  });

  it("reversing an entry gives the same state as never having recorded it", () => {
    fc.assert(
      fc.property(ledgerArb, fc.nat(), (events, pick) => {
        fc.pre(events.length > 0);
        const target = events[pick % events.length];
        const withReversal = [...events, { id: "rev", kind: "reversal", reversesEntryId: target.id } as LedgerEvent];
        const without = events.filter((event) => event.id !== target.id);
        expect(comparable(replay(withReversal))).toEqual(comparable(replay(without)));
      }),
    );
  });

  it("conserves cost: what went in is either still held or was charged against a sale", () => {
    fc.assert(
      fc.property(ledgerArb, (events) => {
        const result = replay(events);
        const rejected = new Set(result.problems.map((problem) => problem.entryId));
        let costIn = 0n;
        let proceeds = 0n;
        for (const event of events) {
          if (rejected.has(event.id)) continue;
          if (event.kind === "opening_position") costIn += event.quantity * event.priceRial;
          if (event.kind === "buy") costIn += event.quantity * event.priceRial + event.feeRial;
          if (event.kind === "sell") proceeds += event.quantity * event.priceRial - event.feeRial - event.taxRial;
        }
        const held = [...result.positions.values()].reduce((sum, position) => sum + position.costRial, 0n);
        expect(result.realizedPnlRial).toBe(proceeds - (costIn - held));
      }),
    );
  });

  it("a sale moves the average price by less than one rial", () => {
    fc.assert(
      fc.property(qty, price, money, fc.bigInt({ min: 1n, max: 999_999n }), (quantity, priceRial, feeRial, sold) => {
        fc.pre(sold < quantity);
        const before = replay([{ id: "b", kind: "buy", insCode: FOLAD, quantity, priceRial, feeRial }]).positions.get(FOLAD)!;
        const after = replay([
          { id: "b", kind: "buy", insCode: FOLAD, quantity, priceRial, feeRial },
          { id: "s", kind: "sell", insCode: FOLAD, quantity: sold, priceRial, feeRial: 0n, taxRial: 0n },
        ]).positions.get(FOLAD)!;
        // Compare exact averages as fractions: |after.cost/after.q - before.cost/before.q| < 1
        const diff = after.costRial * before.quantity - before.costRial * after.quantity;
        expect(diff >= 0n).toBe(true);
        expect(diff < before.quantity * after.quantity).toBe(true);
      }),
    );
  });
});
