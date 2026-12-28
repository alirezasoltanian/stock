/**
 * Pure dynamic advisor for capital allocations, cash deficits, suspicious duplicates,
 * and unrecorded pre-existing holdings.
 *
 * All money is in integer rials; zero DB side effects so both server code and unit tests
 * can run it deterministically.
 */

import { formatJalali, formatNumberFa, formatToman } from "@/lib/format";
import { replay, type LedgerEvent } from "@/lib/ledger/engine";
import { extractTimeFromNote, isoDayDiff, NEARBY_DATE_WINDOW_DAYS } from "@/lib/proposals/duplicate-match";
import { formatQuantityFa, tradeValueRial } from "@/lib/quantity";

import {
  CAPITAL_CASH_DUST_THRESHOLD_RIAL,
  replayCapital,
  UNALLOCATED_SOURCE,
  type CapitalAllocationSlice,
  type CapitalLedgerEntry,
  type CapitalProblem,
  type CapitalReallocationEvent,
} from "./engine";
import { distributeBigInt } from "./math";

export type ActiveLedgerDuplicate = {
  entryId: string;
  matchedEntryId: string;
  accountId: string;
  insCode: string;
  symbol: string;
  side: "buy" | "sell";
  date: string;
  matchedDate: string;
  dayDiff: number;
  quantity: bigint;
  priceRial: bigint;
  costRial: bigint;
};

export type SplitToFitSuggestion = {
  entryId?: string;
  tradeIndex?: number;
  symbol: string;
  insCode: string | null;
  date: string;
  totalQuantity: bigint;
  fitQuantity: bigint;
  remainderQuantity: bigint;
  entryTotalCostRial: bigint;
  fitCostRial: bigint;
  remainingDustRial: bigint;
};

export type SourceCashAdjustmentKind = "sweep_dust_to_unallocated" | "top_up_from_unallocated";

export type SourceCashAdjustmentSuggestion = {
  kind: SourceCashAdjustmentKind;
  sourceId: string;
  sourceName: string;
  amountRial: bigint;
  date: string;
  unallocatedAvailableRial: bigint;
  label: string;
};

export type CapitalCoverOption =
  | {
      kind: "top_up_from_unallocated";
      label: string;
      amountRial: bigint;
      date: string;
      unallocatedAvailableRial: bigint;
    }
  | {
      kind: "split_to_fit";
      label: string;
      suggestion: SplitToFitSuggestion;
    }
  | {
      kind: "leave_excess_unallocated";
      label: string;
      fitEntryIds: string[];
      unallocatedEntryIds: string[];
      remainingCashAfterFitRial: bigint;
    }
  | {
      kind: "record_missing_cash";
      label: string;
      minAmountRial: bigint;
    }
  | {
      kind: "record_missing_holding_sale";
      label: string;
      minAmountRial: bigint;
    }
  | {
      kind: "reverse_duplicates";
      label: string;
      duplicates: ActiveLedgerDuplicate[];
      recoverableRial: bigint;
    };

export type ProposedAllocationTarget = {
  ledgerEntryId: string;
  quantity?: bigint;
  amountRial?: bigint;
};

export type CapitalAllocationAnalysis = {
  ok: boolean;
  blockedByNegativeCash: boolean;
  problems: CapitalProblem[];
  sourceId: string;
  sourceName: string;
  beforeCashRial: bigint;
  afterCashRial: bigint;
  unallocatedAfterCashRial: bigint;
  minChronologicalCashRial: bigint;
  deficitRial: bigint;
  duplicateSuspects: ActiveLedgerDuplicate[];
  splitSuggestions: SplitToFitSuggestion[];
  coverOptions: CapitalCoverOption[];
  dustSweepSuggestion: SourceCashAdjustmentSuggestion | null;
  summaryMessage: string | null;
};

export type MissingHoldingAlert = {
  symbol: string;
  insCode: string | null;
  firstSellDate: string;
  heldQuantity: bigint;
  requiredQuantity: bigint;
  shortfallQuantity: bigint;
  message: string;
};

export type SourceDeficitAlert = {
  sourceId: string;
  sourceName: string;
  availableCashRial: bigint;
  projectedCashRial: bigint;
  deficitRial: bigint;
  suggestedSplits: SplitToFitSuggestion[];
  message: string;
};

export type TradeBatchReadiness = {
  missingHoldings: MissingHoldingAlert[];
  accountCashDeficit: {
    currentCashRial: bigint;
    projectedCashRial: bigint;
    minChronologicalCashRial: bigint;
    deficitRial: bigint;
    message: string;
  } | null;
  sourceDeficits: SourceDeficitAlert[];
  cashAdjustments: SourceCashAdjustmentSuggestion[];
  unallocatedBuyFitSuggestions: {
    sourceId: string;
    sourceName: string;
    availableCashRial: bigint;
    wholeFits: { tradeIndex: number; symbol: string; costRial: bigint; remainingCashRial: bigint }[];
    bestSplits: SplitToFitSuggestion[];
  }[];
  warnings: string[];
};

function findReversedLedgerIds(entries: CapitalLedgerEntry[]): Set<string> {
  const reversed = new Set<string>();
  const seen = new Set<string>();
  const sorted = entries.toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  for (const item of sorted) {
    if (item.event.kind === "reversal" && seen.has(item.event.reversesEntryId)) {
      reversed.add(item.event.reversesEntryId);
    }
    seen.add(item.id);
  }
  return reversed;
}

function entryBuyCostRial(event: Extract<LedgerEvent, { kind: "buy" }>): bigint {
  return tradeValueRial(event.quantity, event.priceRial, event.insCode) + event.feeRial;
}

/**
 * Scans active (non-reversed) buy/sell entries in an account for likely duplicates
 * (same instrument, side, quantity, price within ±NEARBY_DATE_WINDOW_DAYS, without conflicting times).
 */
export function findActiveLedgerDuplicates(
  entries: CapitalLedgerEntry[],
  symbolByInsCode: Map<string, string> = new Map(),
): ActiveLedgerDuplicate[] {
  const reversed = findReversedLedgerIds(entries);
  const activeTrades = entries
    .filter((item) => {
      if (reversed.has(item.id)) return false;
      return item.event.kind === "buy" || item.event.kind === "sell";
    })
    .toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);

  const used = new Set<string>();
  const found: ActiveLedgerDuplicate[] = [];

  for (let i = 0; i < activeTrades.length; i++) {
    const first = activeTrades[i];
    if (used.has(first.id)) continue;
    if (first.event.kind !== "buy" && first.event.kind !== "sell") continue;
    const firstTime = extractTimeFromNote(first.note);

    for (let j = i + 1; j < activeTrades.length; j++) {
      const second = activeTrades[j];
      if (used.has(second.id)) continue;
      if (second.event.kind !== first.event.kind) continue;
      if (second.accountId !== first.accountId) continue;
      if (
        second.event.insCode !== first.event.insCode ||
        second.event.quantity !== first.event.quantity ||
        second.event.priceRial !== first.event.priceRial
      ) {
        continue;
      }
      const diff = isoDayDiff(first.date, second.date);
      if (diff > NEARBY_DATE_WINDOW_DAYS) continue;
      const secondTime = extractTimeFromNote(second.note);
      if (diff === 0 && firstTime && secondTime && firstTime !== secondTime) continue;

      used.add(first.id);
      used.add(second.id);
      const costRial =
        second.event.kind === "buy"
          ? entryBuyCostRial(second.event)
          : tradeValueRial(second.event.quantity, second.event.priceRial, second.event.insCode) -
            second.event.feeRial -
            second.event.taxRial;

      found.push({
        entryId: second.id,
        matchedEntryId: first.id,
        accountId: second.accountId,
        insCode: second.event.insCode,
        symbol: symbolByInsCode.get(second.event.insCode) ?? second.event.insCode,
        side: second.event.kind,
        date: second.date,
        matchedDate: first.date,
        dayDiff: diff,
        quantity: second.event.quantity,
        priceRial: second.event.priceRial,
        costRial,
      });
      break;
    }
  }

  return found;
}

/**
 * Computes the exact maximum share quantity of a buy entry that fits inside `availableRial`
 * using the exact same proportional fee distribution (`distributeBigInt`) as `replayCapital`.
 * Returns null if not even 1 unit fits or if the entire entry already fits.
 */
export function computeMaxFitQuantity(params: {
  availableRial: bigint;
  quantity: bigint;
  priceRial: bigint;
  feeRial: bigint;
  insCode: string | null;
}): {
  fitQuantity: bigint;
  remainderQuantity: bigint;
  entryTotalCostRial: bigint;
  fitCostRial: bigint;
  remainingDustRial: bigint;
} | null {
  const { availableRial, quantity, priceRial, feeRial, insCode } = params;
  if (availableRial <= 0n || quantity <= 1n) return null;

  const entryTotalCostRial = tradeValueRial(quantity, priceRial, insCode) + feeRial;
  if (entryTotalCostRial <= availableRial) return null;

  const costForQty = (q: bigint): bigint => {
    if (q <= 0n) return 0n;
    if (q >= quantity) return entryTotalCostRial;
    const [sliceFee] = distributeBigInt(feeRial, [q, quantity - q]);
    return tradeValueRial(q, priceRial, insCode) + sliceFee;
  };

  // Binary search for largest q in [1, quantity - 1] with costForQty(q) <= availableRial.
  let lo = 1n;
  let hi = quantity - 1n;
  let best = 0n;
  while (lo <= hi) {
    const mid = (lo + hi) / 2n;
    if (costForQty(mid) <= availableRial) {
      best = mid;
      lo = mid + 1n;
    } else {
      hi = mid - 1n;
    }
  }

  if (best <= 0n) return null;
  const fitCostRial = costForQty(best);
  return {
    fitQuantity: best,
    remainderQuantity: quantity - best,
    entryTotalCostRial,
    fitCostRial,
    remainingDustRial: availableRial - fitCostRial,
  };
}

/**
 * Tracks the minimum chronological cash balance for `sourceId` in `accountId` across active events.
 */
function minChronologicalSourceCash(
  entries: CapitalLedgerEntry[],
  allocations: CapitalAllocationSlice[],
  reallocations: CapitalReallocationEvent[],
  accountId: string,
  sourceId: string,
): bigint {
  const activeDates = [
    ...new Set([
      ...entries.filter((e) => e.accountId === accountId).map((e) => e.date),
      ...reallocations.filter((r) => r.accountId === accountId).map((r) => r.date),
    ]),
  ].toSorted();

  let minCash = 0n;
  for (const date of activeDates) {
    const upToEntries = entries.filter((e) => e.accountId === accountId && e.date <= date);
    const upToReallocs = reallocations.filter((r) => r.accountId === accountId && r.date <= date);
    const state = replayCapital(upToEntries, allocations, upToReallocs);
    const cash = state.sources.get(sourceId)?.byAccount.get(accountId)?.cashRial ?? 0n;
    if (cash < minCash) minCash = cash;
  }
  return minCash;
}

/**
 * Analyzes allocating a set of existing ledger entries to `targetSourceId` in `accountId`.
 * Detects negative cash deficits, suspicious duplicates, and computes dynamic cover options
 * including exact share splits that minimize leftover dust cash.
 */
export function analyzeCapitalAllocationPlan(params: {
  entries: CapitalLedgerEntry[];
  allocations: CapitalAllocationSlice[];
  reallocations?: CapitalReallocationEvent[];
  accountId: string;
  targetSourceId: string;
  targetSourceName: string;
  targets: ProposedAllocationTarget[];
  symbolByInsCode?: Map<string, string>;
}): CapitalAllocationAnalysis {
  const {
    entries,
    allocations,
    reallocations = [],
    accountId,
    targetSourceId,
    targetSourceName,
    targets,
    symbolByInsCode = new Map(),
  } = params;

  const accountEntries = entries.filter((e) => e.accountId === accountId);
  const entryById = new Map(accountEntries.map((e) => [e.id, e]));
  const reversed = findReversedLedgerIds(accountEntries);

  const beforeState = replayCapital(accountEntries, allocations, reallocations);
  const beforeCashRial = beforeState.sources.get(targetSourceId)?.byAccount.get(accountId)?.cashRial ?? 0n;

  // Build next allocations replacing any existing slices on targeted entries for targetSourceId (or full replacement when full entry targeted).
  const targetIds = new Set(targets.map((t) => t.ledgerEntryId));
  const nextSlices: CapitalAllocationSlice[] = allocations.filter(
    (slice) => !(targetIds.has(slice.ledgerEntryId) && slice.capitalSourceId === targetSourceId),
  );

  for (const target of targets) {
    const row = entryById.get(target.ledgerEntryId);
    if (!row || reversed.has(row.id) || row.event.kind === "reversal") continue;
    const ev = row.event;
    const isPosition =
      ev.kind === "buy" ||
      ev.kind === "sell" ||
      ev.kind === "opening_position" ||
      ev.kind === "bonus_issue" ||
      ((ev.kind === "transfer_in" || ev.kind === "transfer_out") && Boolean(ev.insCode));

    if (isPosition) {
      const totalQty =
        ev.kind === "buy" || ev.kind === "sell" || ev.kind === "opening_position" || ev.kind === "bonus_issue"
          ? ev.quantity
          : ev.kind === "transfer_in" || ev.kind === "transfer_out"
            ? (ev.quantity ?? 0n)
            : 0n;
      const qty = target.quantity ?? totalQty;
      if (qty > 0n) {
        nextSlices.push({ ledgerEntryId: row.id, capitalSourceId: targetSourceId, quantity: qty, amountRial: null });
      }
    } else {
      const totalAmount =
        ev.kind === "deposit" || ev.kind === "withdrawal" || ev.kind === "dividend" || ev.kind === "opening_cash"
          ? ev.amountRial
          : ev.kind === "transfer_in" || ev.kind === "transfer_out"
            ? (ev.amountRial ?? 0n)
            : 0n;
      const amt = target.amountRial ?? totalAmount;
      if (amt > 0n) {
        nextSlices.push({ ledgerEntryId: row.id, capitalSourceId: targetSourceId, quantity: null, amountRial: amt });
      }
    }
  }

  const afterState = replayCapital(accountEntries, nextSlices, reallocations);
  const beforeProblemKeys = new Set(beforeState.problems.map((p) => `${p.entryId}:${p.sourceId}:${p.code}`));
  const newlyBroken = afterState.problems.filter((p) => !beforeProblemKeys.has(`${p.entryId}:${p.sourceId}:${p.code}`));

  const afterCashRial = afterState.sources.get(targetSourceId)?.byAccount.get(accountId)?.cashRial ?? 0n;
  const unallocatedAfterCashRial = afterState.sources.get(UNALLOCATED_SOURCE)?.byAccount.get(accountId)?.cashRial ?? 0n;
  const minChronCash = minChronologicalSourceCash(accountEntries, nextSlices, reallocations, accountId, targetSourceId);
  const deficitRial = afterCashRial < 0n ? -afterCashRial : 0n;
  const duplicateSuspects = findActiveLedgerDuplicates(accountEntries, symbolByInsCode);

  const targetedRows = targets
    .map((t) => entryById.get(t.ledgerEntryId))
    .filter((row): row is CapitalLedgerEntry => Boolean(row && !reversed.has(row.id) && row.event.kind !== "reversal"))
    .toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  const buyTargets = targetedRows.filter(
    (row): row is CapitalLedgerEntry & { event: Extract<LedgerEvent, { kind: "buy" }> } => row.event.kind === "buy",
  );
  const latestTargetedDate =
    buyTargets[buyTargets.length - 1]?.date ?? targetedRows[targetedRows.length - 1]?.date ?? "";

  const splitSuggestions: SplitToFitSuggestion[] = [];
  const coverOptions: CapitalCoverOption[] = [];

  if (deficitRial > 0n) {
    if (deficitRial <= CAPITAL_CASH_DUST_THRESHOLD_RIAL && unallocatedAfterCashRial >= deficitRial && latestTargetedDate) {
      coverOptions.push({
        kind: "top_up_from_unallocated",
        label: `تکمیل کسری ${formatToman(deficitRial)} از پول آزاد (تخصیص‌نیافته) تا کل سهم یک‌جا روی «${targetSourceName}» ثبت شود`,
        amountRial: deficitRial,
        date: latestTargetedDate,
        unallocatedAvailableRial: unallocatedAfterCashRial,
      });
    }

    // Cash available to spend on targeted buys = afterCashRial + total cost of targeted buys (from nextSlices).
    let targetedBuySpend = 0n;
    for (const buy of buyTargets) {
      const slice = nextSlices.find((s) => s.ledgerEntryId === buy.id && s.capitalSourceId === targetSourceId);
      const q = slice?.quantity ?? buy.event.quantity;
      const fee =
        q === buy.event.quantity ? buy.event.feeRial : distributeBigInt(buy.event.feeRial, [q, buy.event.quantity - q])[0];
      targetedBuySpend += tradeValueRial(q, buy.event.priceRial, buy.event.insCode) + fee;
    }
    const spendableCash = afterCashRial + targetedBuySpend;

    const fitEntryIds: string[] = [];
    const unallocatedEntryIds: string[] = [];
    let runningCash = spendableCash;

    for (const buy of buyTargets) {
      const cost = entryBuyCostRial(buy.event);
      if (runningCash >= cost) {
        fitEntryIds.push(buy.id);
        runningCash -= cost;
      } else {
        unallocatedEntryIds.push(buy.id);
      }
    }

    // For each overflowing buy, compute an exact split against remaining `runningCash` (or `beforeCashRial` if only one buy).
    const splitBudget = runningCash > 0n ? runningCash : beforeCashRial;
    if (splitBudget > 0n) {
      for (const buy of buyTargets) {
        if (fitEntryIds.includes(buy.id)) continue;
        const fit = computeMaxFitQuantity({
          availableRial: splitBudget,
          quantity: buy.event.quantity,
          priceRial: buy.event.priceRial,
          feeRial: buy.event.feeRial,
          insCode: buy.event.insCode,
        });
        if (fit) {
          splitSuggestions.push({
            entryId: buy.id,
            symbol: symbolByInsCode.get(buy.event.insCode) ?? buy.event.insCode,
            insCode: buy.event.insCode,
            date: buy.date,
            totalQuantity: buy.event.quantity,
            ...fit,
          });
        }
      }
      splitSuggestions.sort((a, b) => (a.remainingDustRial < b.remainingDustRial ? -1 : a.remainingDustRial > b.remainingDustRial ? 1 : 0));
    }

    for (const suggestion of splitSuggestions.slice(0, 3)) {
      coverOptions.push({
        kind: "split_to_fit",
        label: `تخصیص جزئی ${suggestion.symbol} (${formatJalali(suggestion.date)}): ${formatQuantityFa(suggestion.fitQuantity, suggestion.insCode)} سهم از «${targetSourceName}» و ${formatQuantityFa(suggestion.remainderQuantity, suggestion.insCode)} سهم بدون برچسب (مانده‌ی نقد منبع: فقط ${formatToman(suggestion.remainingDustRial)})`,
        suggestion,
      });
    }

    if (fitEntryIds.length > 0 && unallocatedEntryIds.length > 0) {
      coverOptions.push({
        kind: "leave_excess_unallocated",
        label: `فقط ${formatNumberFa(fitEntryIds.length)} خرید داخل سقف بودجه روی «${targetSourceName}» ثبت شود و ${formatNumberFa(unallocatedEntryIds.length)} خرید مازاد بدون برچسب (پول عادی حساب) بماند (مانده‌ی نقد منبع: ${formatToman(runningCash)})`,
        fitEntryIds,
        unallocatedEntryIds,
        remainingCashAfterFitRial: runningCash,
      });
    }

    if (duplicateSuspects.length > 0) {
      const buyDups = duplicateSuspects.filter((d) => d.side === "buy");
      const recoverableRial = buyDups.reduce((acc, d) => acc + d.costRial, 0n);
      if (buyDups.length > 0) {
        const names = buyDups
          .map((d) => `${d.symbol} (${formatQuantityFa(d.quantity, d.insCode)} سهم در ${formatJalali(d.date)} و ${formatJalali(d.matchedDate)})`)
          .join("، ");
        coverOptions.push({
          kind: "reverse_duplicates",
          label: `بررسی و برگشت ردیف‌های مشکوک به تکرار (${names}) که ${formatToman(recoverableRial)} نقد آزاد می‌کند`,
          duplicates: buyDups,
          recoverableRial,
        });
      }
    }

    coverOptions.push({
      kind: "record_missing_cash",
      label: `ثبت حداقل ${formatToman(deficitRial)} موجودی نقد قبلی کارگزاری یا واریز ثبت‌نشده برای پوشش کسری`,
      minAmountRial: deficitRial,
    });

    coverOptions.push({
      kind: "record_missing_holding_sale",
      label: `ثبت فروش سهم قبلی (که هنوز وارد سیستم نشده) اگر این خرید از محل فروش سهم دیگری تأمین شده است`,
      minAmountRial: deficitRial,
    });
  }

  const blockedByNegativeCash = deficitRial > 0n;
  const ok = newlyBroken.length === 0 && !blockedByNegativeCash;
  const dustSweepSuggestion: SourceCashAdjustmentSuggestion | null =
    ok &&
    buyTargets.length > 0 &&
    afterCashRial > 0n &&
    afterCashRial <= CAPITAL_CASH_DUST_THRESHOLD_RIAL &&
    latestTargetedDate
      ? {
          kind: "sweep_dust_to_unallocated",
          sourceId: targetSourceId,
          sourceName: targetSourceName,
          amountRial: afterCashRial,
          date: latestTargetedDate,
          unallocatedAvailableRial: unallocatedAfterCashRial,
          label: `بازگرداندن ${formatToman(afterCashRial)} باقیماندهٔ «${targetSourceName}» به پول آزاد (ماندهٔ منبع صفر شود)`,
        }
      : null;

  const summaryMessage = blockedByNegativeCash
    ? `تخصیص کامل انجام نشد چون نقد منبع «${targetSourceName}» به اندازهٔ ${formatToman(deficitRial)} منفی می‌شود (ماندهٔ فعلی: ${formatToman(beforeCashRial)}). لطفاً یکی از گزینه‌های پوشش کسری را انتخاب کنید.`
    : null;

  return {
    ok,
    blockedByNegativeCash,
    problems: newlyBroken,
    sourceId: targetSourceId,
    sourceName: targetSourceName,
    beforeCashRial,
    afterCashRial,
    unallocatedAfterCashRial,
    minChronologicalCashRial: minChronCash,
    deficitRial,
    duplicateSuspects,
    splitSuggestions,
    coverOptions,
    dustSweepSuggestion,
    summaryMessage,
  };
}

/**
 * Checks a batch of candidate trades (from screenshot or chat) for:
 * 1. Sells of symbols with insufficient/unrecorded holdings (e.g. selling a pre-existing stock not yet imported)
 * 2. Account-wide projected negative cash
 * 3. Named capital source negative cash + exact split suggestions
 * 4. Unallocated buys that could consume remaining cash of a funded capital source cleanly
 */
export function analyzeTradeBatchReadiness(params: {
  entries: CapitalLedgerEntry[];
  allocations: CapitalAllocationSlice[];
  reallocations?: CapitalReallocationEvent[];
  accountId: string;
  sourceNameById: Map<string, string>;
  trades: {
    symbol: string;
    insCode: string | null;
    side: "buy" | "sell";
    date: string;
    quantity: bigint;
    priceRial: bigint;
    feeRial?: bigint | null;
    taxRial?: bigint | null;
    allocations?: { capitalSourceId: string | null; sourceName: string; quantity: bigint | null }[];
    excluded?: boolean;
  }[];
}): TradeBatchReadiness {
  const { entries, allocations, reallocations = [], accountId, sourceNameById, trades } = params;
  const accountEntries = entries.filter((e) => e.accountId === accountId);

  const included = trades
    .map((trade, index) => ({ trade, index }))
    .filter(({ trade }) => !trade.excluded);

  // 1. Check chronological position sufficiency for sells (detect unrecorded pre-existing holdings like موج).
  const baseState = replay(accountEntries.map((e) => e.event));
  const simEntries: CapitalLedgerEntry[] = [...accountEntries];
  const simAllocations: CapitalAllocationSlice[] = [...allocations];

  const chronologicalBatch = [...included].toSorted((a, b) => a.trade.date.localeCompare(b.trade.date) || a.index - b.index);
  const missingByKey = new Map<string, MissingHoldingAlert>();

  // Track running positions chronologically per date.
  const simPositions = new Map<string, bigint>();
  const reversed = findReversedLedgerIds(accountEntries);
  const activeLedger = accountEntries
    .filter((e) => e.event.kind !== "reversal" && !reversed.has(e.id))
    .toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);

  type SimOp =
    | { date: string; order: 0; seq: number; kind: "ledger"; entry: CapitalLedgerEntry }
    | { date: string; order: 1; seq: number; kind: "batch"; index: number; trade: (typeof included)[number]["trade"] };

  const ops: SimOp[] = [
    ...activeLedger.map((entry) => ({ date: entry.date, order: 0 as const, seq: entry.seq, kind: "ledger" as const, entry })),
    ...chronologicalBatch.map(({ trade, index }) => ({ date: trade.date, order: 1 as const, seq: index, kind: "batch" as const, index, trade })),
  ].toSorted((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.seq - b.seq);

  let runningAccountCash = 0n;
  let minChronAccountCash = 0n;

  for (const op of ops) {
    if (op.kind === "ledger") {
      const ev = op.entry.event;
      switch (ev.kind) {
        case "opening_cash":
        case "deposit":
        case "dividend":
          runningAccountCash += ev.amountRial;
          break;
        case "withdrawal":
          runningAccountCash -= ev.amountRial;
          break;
        case "opening_position":
        case "bonus_issue":
          simPositions.set(ev.insCode, (simPositions.get(ev.insCode) ?? 0n) + ev.quantity);
          break;
        case "buy":
          simPositions.set(ev.insCode, (simPositions.get(ev.insCode) ?? 0n) + ev.quantity);
          runningAccountCash -= entryBuyCostRial(ev);
          break;
        case "sell": {
          const prev = simPositions.get(ev.insCode) ?? 0n;
          simPositions.set(ev.insCode, prev >= ev.quantity ? prev - ev.quantity : 0n);
          runningAccountCash += tradeValueRial(ev.quantity, ev.priceRial, ev.insCode) - ev.feeRial - ev.taxRial;
          break;
        }
        case "transfer_in":
          if (ev.insCode && ev.quantity) simPositions.set(ev.insCode, (simPositions.get(ev.insCode) ?? 0n) + ev.quantity);
          else if (ev.amountRial) runningAccountCash += ev.amountRial;
          break;
        case "transfer_out":
          if (ev.insCode && ev.quantity) {
            const prev = simPositions.get(ev.insCode) ?? 0n;
            simPositions.set(ev.insCode, prev >= ev.quantity ? prev - ev.quantity : 0n);
          } else if (ev.amountRial) runningAccountCash -= ev.amountRial;
          break;
        case "reversal":
          break;
      }
      if (runningAccountCash < minChronAccountCash) minChronAccountCash = runningAccountCash;
    } else {
      const { trade, index } = op;
      const key = trade.insCode ?? `sym:${trade.symbol}`;
      const gross = tradeValueRial(trade.quantity, trade.priceRial, trade.insCode);
      const fee = trade.feeRial ?? 0n;
      const tax = trade.taxRial ?? 0n;

      if (trade.side === "buy") {
        simPositions.set(key, (simPositions.get(key) ?? 0n) + trade.quantity);
        runningAccountCash -= gross + fee;
      } else {
        const held = simPositions.get(key) ?? 0n;
        if (held < trade.quantity) {
          const shortfall = trade.quantity - held;
          const prevAlert = missingByKey.get(key);
          if (prevAlert) {
            prevAlert.requiredQuantity += trade.quantity;
            prevAlert.shortfallQuantity += shortfall;
            prevAlert.message = `موجودی نماد «${trade.symbol}» در دفتر کل کافی نیست (موجودی ثبت‌شده: ${formatQuantityFa(prevAlert.heldQuantity, trade.insCode)}، مجموع فروش: ${formatQuantityFa(prevAlert.requiredQuantity, trade.insCode)}، کسری: ${formatQuantityFa(prevAlert.shortfallQuantity, trade.insCode)}). پیش از تأیید باید موجودی اول‌دورهٔ این نماد (با تاریخ قبل از ${formatJalali(prevAlert.firstSellDate)}) ثبت شود.`;
          } else {
            missingByKey.set(key, {
              symbol: trade.symbol,
              insCode: trade.insCode,
              firstSellDate: trade.date,
              heldQuantity: held,
              requiredQuantity: trade.quantity,
              shortfallQuantity: shortfall,
              message: `موجودی نماد «${trade.symbol}» در دفتر کل کافی نیست (موجودی ثبت‌شده: ${formatQuantityFa(held, trade.insCode)}، فروش: ${formatQuantityFa(trade.quantity, trade.insCode)}، کسری: ${formatQuantityFa(shortfall, trade.insCode)}). پیش از تأیید باید موجودی اول‌دورهٔ این نماد (با تاریخ قبل از ${formatJalali(trade.date)}) ثبت شود.`,
            });
          }
          simPositions.set(key, 0n);
        } else {
          simPositions.set(key, held - trade.quantity);
        }
        runningAccountCash += gross - fee - tax;
      }
      if (runningAccountCash < minChronAccountCash) minChronAccountCash = runningAccountCash;

      if (trade.insCode) {
        const simId = `batch-sim-${index}`;
        simEntries.push({
          id: simId,
          accountId,
          date: trade.date,
          seq: Number.MAX_SAFE_INTEGER - trades.length + index,
          event:
            trade.side === "buy"
              ? { id: simId, kind: "buy", insCode: trade.insCode, quantity: trade.quantity, priceRial: trade.priceRial, feeRial: fee }
              : { id: simId, kind: "sell", insCode: trade.insCode, quantity: trade.quantity, priceRial: trade.priceRial, feeRial: fee, taxRial: tax },
        });
        for (const slice of trade.allocations ?? []) {
          if (slice.capitalSourceId && slice.quantity && slice.quantity > 0n) {
            simAllocations.push({
              ledgerEntryId: simId,
              capitalSourceId: slice.capitalSourceId,
              quantity: slice.quantity,
              amountRial: null,
            });
          }
        }
      }
    }
  }

  const missingHoldings = [...missingByKey.values()];

  const accountCashDeficit =
    runningAccountCash < 0n
      ? {
          currentCashRial: baseState.cashRial,
          projectedCashRial: runningAccountCash,
          minChronologicalCashRial: minChronAccountCash,
          deficitRial: -runningAccountCash,
          message: `با ثبت این معامله‌ها ماندهٔ نقد حساب به ${formatToman(runningAccountCash)} (منفی) می‌رسد. احتمالاً موجودی نقد قبلی در کارگزاری، واریز ثبت‌نشده یا فروش سهمی از قبل داشته‌اید که هنوز وارد نشده (یا ردیف تکراری وجود دارد).`,
        }
      : null;

  // 2. Check named capital sources before vs after batch for negative source cash and dust/shortfall settlements.
  const capBefore = replayCapital(accountEntries, allocations, reallocations);
  const capAfter = replayCapital(simEntries, simAllocations, reallocations);
  const unallocatedAfterCash = capAfter.sources.get(UNALLOCATED_SOURCE)?.byAccount.get(accountId)?.cashRial ?? 0n;
  const touchedSourceIds = new Set(
    included.flatMap(({ trade }) => (trade.allocations ?? []).map((a) => a.capitalSourceId).filter((id): id is string => Boolean(id))),
  );

  const sourceDeficits: SourceDeficitAlert[] = [];
  const cashAdjustments: SourceCashAdjustmentSuggestion[] = [];
  for (const sourceId of touchedSourceIds) {
    const beforeCash = capBefore.sources.get(sourceId)?.byAccount.get(accountId)?.cashRial ?? 0n;
    const afterCash = capAfter.sources.get(sourceId)?.byAccount.get(accountId)?.cashRial ?? 0n;
    const sourceName = sourceNameById.get(sourceId) ?? sourceId;
    const sourceBuyDates = included
      .filter(({ trade }) => trade.side === "buy" && (trade.allocations ?? []).some((a) => a.capitalSourceId === sourceId))
      .map(({ trade }) => trade.date)
      .toSorted();
    const latestBuyDate = sourceBuyDates[sourceBuyDates.length - 1] ?? "";

    if (afterCash < 0n) {
      const deficitRial = -afterCash;
      const canTopUpFromUnallocated =
        Boolean(latestBuyDate) && deficitRial <= CAPITAL_CASH_DUST_THRESHOLD_RIAL && unallocatedAfterCash >= deficitRial;
      if (canTopUpFromUnallocated) {
        cashAdjustments.push({
          kind: "top_up_from_unallocated",
          sourceId,
          sourceName,
          amountRial: deficitRial,
          date: latestBuyDate,
          unallocatedAvailableRial: unallocatedAfterCash,
          label: `تکمیل ${formatToman(deficitRial)} کسری «${sourceName}» از پول آزاد تا کل سهم یک‌جا روی این منبع ثبت شود`,
        });
      }

      const suggestedSplits: SplitToFitSuggestion[] = [];
      if (beforeCash > 0n) {
        for (const { trade, index } of included) {
          if (trade.side !== "buy") continue;
          if (!(trade.allocations ?? []).some((a) => a.capitalSourceId === sourceId)) continue;
          const fit = computeMaxFitQuantity({
            availableRial: beforeCash,
            quantity: trade.quantity,
            priceRial: trade.priceRial,
            feeRial: trade.feeRial ?? 0n,
            insCode: trade.insCode,
          });
          if (fit) {
            suggestedSplits.push({
              tradeIndex: index,
              symbol: trade.symbol,
              insCode: trade.insCode,
              date: trade.date,
              totalQuantity: trade.quantity,
              ...fit,
            });
          }
        }
        suggestedSplits.sort((a, b) => (a.remainingDustRial < b.remainingDustRial ? -1 : a.remainingDustRial > b.remainingDustRial ? 1 : 0));
      }
      const actionHint = canTopUpFromUnallocated
        ? ` (می‌توانید هنگام تأیید تیک تکمیل ${formatToman(deficitRial)} از پول آزاد را بزنید تا سهم تکه‌تکه نشود)`
        : suggestedSplits[0]
          ? ` (پیشنهاد تقسیم بدون پول خورده: ${formatQuantityFa(suggestedSplits[0].fitQuantity, suggestedSplits[0].insCode)} سهم ${suggestedSplits[0].symbol} از «${sourceName}» و ${formatQuantityFa(suggestedSplits[0].remainderQuantity, suggestedSplits[0].insCode)} سهم بدون برچسب)`
          : "";
      sourceDeficits.push({
        sourceId,
        sourceName,
        availableCashRial: beforeCash,
        projectedCashRial: afterCash,
        deficitRial,
        suggestedSplits,
        message: `ماندهٔ نقد منبع «${sourceName}» (${formatToman(beforeCash)}) برای پوشش کامل خریدهای تخصیص‌داده‌شده کافی نیست و ${formatToman(deficitRial)} کم می‌آورد${actionHint}.`,
      });
    } else if (latestBuyDate && afterCash > 0n && afterCash <= CAPITAL_CASH_DUST_THRESHOLD_RIAL) {
      cashAdjustments.push({
        kind: "sweep_dust_to_unallocated",
        sourceId,
        sourceName,
        amountRial: afterCash,
        date: latestBuyDate,
        unallocatedAvailableRial: unallocatedAfterCash,
        label: `بازگرداندن ${formatToman(afterCash)} باقیماندهٔ «${sourceName}» به پول آزاد (ماندهٔ منبع صفر شود)`,
      });
    }
  }

  // 3. For any funded named capital source with significant positive cash (> dust threshold) and unallocated buys, compute fit & split suggestions.
  const unallocatedBuys = included.filter(({ trade }) => trade.side === "buy" && (trade.allocations ?? []).length === 0);
  const unallocatedBuyFitSuggestions: TradeBatchReadiness["unallocatedBuyFitSuggestions"] = [];
  if (unallocatedBuys.length > 0) {
    for (const [sourceId, src] of capBefore.sources) {
      if (sourceId === UNALLOCATED_SOURCE) continue;
      const availableCashRial = src.byAccount.get(accountId)?.cashRial ?? 0n;
      if (availableCashRial <= CAPITAL_CASH_DUST_THRESHOLD_RIAL) continue;
      const sourceName = sourceNameById.get(sourceId) ?? sourceId;
      const wholeFits: { tradeIndex: number; symbol: string; costRial: bigint; remainingCashRial: bigint }[] = [];
      const bestSplits: SplitToFitSuggestion[] = [];

      for (const { trade, index } of unallocatedBuys) {
        const fee = trade.feeRial ?? 0n;
        const costRial = tradeValueRial(trade.quantity, trade.priceRial, trade.insCode) + fee;
        if (costRial <= availableCashRial) {
          wholeFits.push({ tradeIndex: index, symbol: trade.symbol, costRial, remainingCashRial: availableCashRial - costRial });
        } else {
          const fit = computeMaxFitQuantity({
            availableRial: availableCashRial,
            quantity: trade.quantity,
            priceRial: trade.priceRial,
            feeRial: fee,
            insCode: trade.insCode,
          });
          if (fit) {
            bestSplits.push({
              tradeIndex: index,
              symbol: trade.symbol,
              insCode: trade.insCode,
              date: trade.date,
              totalQuantity: trade.quantity,
              ...fit,
            });
          }
        }
      }

      wholeFits.sort((a, b) => (a.remainingCashRial < b.remainingCashRial ? -1 : a.remainingCashRial > b.remainingCashRial ? 1 : 0));
      bestSplits.sort((a, b) => (a.remainingDustRial < b.remainingDustRial ? -1 : a.remainingDustRial > b.remainingDustRial ? 1 : 0));

      if (wholeFits.length > 0 || bestSplits.length > 0) {
        unallocatedBuyFitSuggestions.push({ sourceId, sourceName, availableCashRial, wholeFits, bestSplits });
      }
    }
  }

  const warnings: string[] = [
    ...missingHoldings.map((m) => m.message),
    ...sourceDeficits.map((s) => s.message),
    ...(accountCashDeficit ? [accountCashDeficit.message] : []),
  ];

  return {
    missingHoldings,
    accountCashDeficit,
    sourceDeficits,
    cashAdjustments,
    unallocatedBuyFitSuggestions,
    warnings,
  };
}
