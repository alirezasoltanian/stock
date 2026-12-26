import { toLatinDigits } from "@/lib/dates";
import { formatJalali, formatNumberFa } from "@/lib/format";
import { formatQuantityFa } from "@/lib/quantity";

/** Maximum calendar-day gap between two otherwise identical trades to still flag as a likely duplicate. */
export const NEARBY_DATE_WINDOW_DAYS = 5;

const TIME_PATTERN = /\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/;

/** Normalizes Persian/Arabic or ASCII time like "۱۰:۱۰:۵۷" or "9:04:42" to "10:10:57" / "09:04:42" (or "HH:MM"). */
export function normalizeTradeTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const latin = toLatinDigits(raw).trim();
  const match = TIME_PATTERN.exec(latin);
  if (!match) return null;
  const hh = match[1].padStart(2, "0");
  const mm = match[2];
  const ss = match[3];
  return ss !== undefined ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
}

/** Extracts an execution time (HH:MM:SS or HH:MM) embedded in a ledger note, if any. */
export function extractTimeFromNote(note: string | null | undefined): string | null {
  return normalizeTradeTime(note);
}

/** Appends "ساعت HH:MM:SS" to a ledger note when a valid execution time is known and not already present. */
export function appendTimeToNote(note: string, executedTime: string | null | undefined): string {
  const normalized = normalizeTradeTime(executedTime);
  const trimmed = note.trim();
  if (!normalized) return trimmed;
  if (extractTimeFromNote(trimmed) === normalized) return trimmed;
  return trimmed ? `${trimmed} · ساعت ${normalized}` : `ساعت ${normalized}`;
}

/** Calendar-day absolute difference between two ISO YYYY-MM-DD dates. */
export function isoDayDiff(a: string, b: string): number {
  const msA = Date.parse(`${a}T00:00:00Z`);
  const msB = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return Number.POSITIVE_INFINITY;
  return Math.round(Math.abs(msA - msB) / 86_400_000);
}

/** Compares two normalized times; returns "same", "different", or "unknown" if either is absent. */
function compareTimes(a: string | null, b: string | null): "same" | "different" | "unknown" {
  if (!a || !b) return "unknown";
  if (a === b) return "same";
  // If one has seconds and the other only HH:MM, compare HH:MM prefix.
  if (a.length !== b.length && a.slice(0, 5) === b.slice(0, 5)) return "same";
  return "different";
}

export type DuplicateCandidateTrade = {
  index: number;
  insCode: string | null;
  symbol: string;
  side: "buy" | "sell";
  date: string;
  quantity: bigint;
  priceRial: bigint;
  executedTime?: string | null;
  note?: string | null;
  excluded?: boolean;
};

export type ExistingLedgerTrade = {
  id: string;
  side: "buy" | "sell";
  date: string;
  insCode: string;
  quantity: bigint;
  priceRial: bigint;
  note: string | null;
};

export type ExistingPendingProposal = {
  proposalId: string;
  title: string;
  trades: {
    insCode: string | null;
    symbol: string;
    side: "buy" | "sell";
    date: string;
    quantity: bigint;
    priceRial: bigint;
    executedTime?: string | null;
    note?: string | null;
    excluded?: boolean;
  }[];
};

export type DuplicateMatchKind = "exact_time" | "exact" | "nearby_date" | "pending_proposal";

export type TradeDuplicateMatch = {
  index: number;
  kind: DuplicateMatchKind;
  matchedDate: string;
  matchedTime: string | null;
  existingEntryId?: string;
  existingProposalId?: string;
  existingProposalTitle?: string;
  message: string;
};

function candidateTime(trade: { executedTime?: string | null; note?: string | null }): string | null {
  return normalizeTradeTime(trade.executedTime) ?? extractTimeFromNote(trade.note);
}

function normalizeSymbolKey(symbol: string): string {
  return symbol.trim().replaceAll("ي", "ی").replaceAll("ك", "ک").replace(/\s+/g, "");
}

function sameInstrument(aInsCode: string | null, aSymbol: string, bInsCode: string | null, bSymbol: string): boolean {
  if (aInsCode && bInsCode) return aInsCode === bInsCode;
  if (!aInsCode && !bInsCode) return normalizeSymbolKey(aSymbol) === normalizeSymbolKey(bSymbol);
  return false;
}

function formatTradeLabel(candidate: DuplicateCandidateTrade): string {
  const sideLabel = candidate.side === "buy" ? "خرید" : "فروش";
  const qty = formatQuantityFa(candidate.quantity, candidate.insCode);
  const price = formatNumberFa(candidate.priceRial);
  return `${sideLabel} ${qty} ${candidate.symbol} به قیمت ${price} ریال`;
}

/**
 * Finds likely duplicate trades against active (non-reversed) ledger entries and other pending proposals.
 *
 * Matching tiers (highest confidence first):
 * 1. `exact_time`: same instrument, side, date, quantity, price, and execution time (HH:MM[:SS]).
 * 2. `exact`: same instrument, side, date, quantity, price (and times do not conflict).
 * 3. `nearby_date`: same instrument, side, quantity, price within ±NEARBY_DATE_WINDOW_DAYS calendar days.
 * 4. `pending_proposal`: same instrument, side, quantity, price (within ±NEARBY_DATE_WINDOW_DAYS) in another pending proposal.
 *
 * Existing entries are consumed 1-to-1 so legitimate multiple fills on the same day are not over-flagged.
 */
export function findTradeDuplicateMatches(
  candidates: DuplicateCandidateTrade[],
  existingLedger: ExistingLedgerTrade[],
  pendingProposals: ExistingPendingProposal[] = [],
): Map<number, TradeDuplicateMatch> {
  const matches = new Map<number, TradeDuplicateMatch>();
  const usedLedgerIds = new Set<string>();
  const usedPendingKeys = new Set<string>();

  const ledgerWithTime = existingLedger.map((entry) => ({
    ...entry,
    time: extractTimeFromNote(entry.note),
  }));

  // Pass 1: Exact time + exact date matches against ledger (highest priority).
  for (const cand of candidates) {
    if (cand.excluded || !cand.insCode) continue;
    const candTime = candidateTime(cand);
    if (!candTime) continue;

    const hit = ledgerWithTime.find(
      (entry) =>
        !usedLedgerIds.has(entry.id) &&
        entry.insCode === cand.insCode &&
        entry.side === cand.side &&
        entry.date === cand.date &&
        entry.quantity === cand.quantity &&
        entry.priceRial === cand.priceRial &&
        compareTimes(candTime, entry.time) === "same",
    );
    if (hit) {
      usedLedgerIds.add(hit.id);
      matches.set(cand.index, {
        index: cand.index,
        kind: "exact_time",
        matchedDate: hit.date,
        matchedTime: hit.time,
        existingEntryId: hit.id,
        message: `احتمال ثبت تکراری: دقیقاً همین معامله (${formatTradeLabel(cand)} در ${formatJalali(hit.date)} ساعت ${hit.time}) قبلاً در دفتر کل ثبت شده است.`,
      });
    }
  }

  // Pass 2: Exact date matches against ledger (when at least one side has no recorded time).
  for (const cand of candidates) {
    if (cand.excluded || !cand.insCode || matches.has(cand.index)) continue;
    const candTime = candidateTime(cand);

    const hit = ledgerWithTime.find(
      (entry) =>
        !usedLedgerIds.has(entry.id) &&
        entry.insCode === cand.insCode &&
        entry.side === cand.side &&
        entry.date === cand.date &&
        entry.quantity === cand.quantity &&
        entry.priceRial === cand.priceRial &&
        compareTimes(candTime, entry.time) !== "different",
    );
    if (hit) {
      usedLedgerIds.add(hit.id);
      matches.set(cand.index, {
        index: cand.index,
        kind: "exact",
        matchedDate: hit.date,
        matchedTime: hit.time,
        existingEntryId: hit.id,
        message: `احتمال ثبت تکراری: معامله‌ای با همین مشخصات (${formatTradeLabel(cand)} در ${formatJalali(hit.date)}) قبلاً در دفتر کل ثبت شده است.`,
      });
    }
  }

  // Pass 3: Nearby-date matches against ledger (±NEARBY_DATE_WINDOW_DAYS, e.g. chat default date vs broker screenshot date).
  for (const cand of candidates) {
    if (cand.excluded || !cand.insCode || matches.has(cand.index)) continue;

    let best: { entry: (typeof ledgerWithTime)[number]; diff: number } | null = null;
    for (const entry of ledgerWithTime) {
      if (usedLedgerIds.has(entry.id)) continue;
      if (
        entry.insCode !== cand.insCode ||
        entry.side !== cand.side ||
        entry.quantity !== cand.quantity ||
        entry.priceRial !== cand.priceRial
      ) {
        continue;
      }
      const diff = isoDayDiff(cand.date, entry.date);
      if (diff >= 1 && diff <= NEARBY_DATE_WINDOW_DAYS && (!best || diff < best.diff)) {
        best = { entry, diff };
      }
    }
    if (best) {
      usedLedgerIds.add(best.entry.id);
      matches.set(cand.index, {
        index: cand.index,
        kind: "nearby_date",
        matchedDate: best.entry.date,
        matchedTime: best.entry.time,
        existingEntryId: best.entry.id,
        message: `احتمال ثبت تکراری: معاملهٔ مشابهی (${formatTradeLabel(cand)}) در تاریخ ${formatJalali(best.entry.date)} (${formatNumberFa(best.diff)} روز فاصله) قبلاً در دفتر کل ثبت شده است.`,
      });
    }
  }

  // Pass 4: Matches against other pending proposals in the same account.
  for (const cand of candidates) {
    if (cand.excluded || matches.has(cand.index)) continue;
    const candTime = candidateTime(cand);

    let found = false;
    for (const prop of pendingProposals) {
      for (let i = 0; i < prop.trades.length; i++) {
        const other = prop.trades[i];
        const key = `${prop.proposalId}:${i}`;
        if (other.excluded || usedPendingKeys.has(key)) continue;
        if (!sameInstrument(cand.insCode, cand.symbol, other.insCode, other.symbol)) continue;
        if (other.side !== cand.side || other.quantity !== cand.quantity || other.priceRial !== cand.priceRial) continue;
        const diff = isoDayDiff(cand.date, other.date);
        if (diff > NEARBY_DATE_WINDOW_DAYS) continue;
        const otherTime = candidateTime(other);
        if (diff === 0 && compareTimes(candTime, otherTime) === "different") continue;

        usedPendingKeys.add(key);
        matches.set(cand.index, {
          index: cand.index,
          kind: "pending_proposal",
          matchedDate: other.date,
          matchedTime: otherTime,
          existingProposalId: prop.proposalId,
          existingProposalTitle: prop.title,
          message: `احتمال ثبت تکراری: معاملهٔ مشابهی همین الان در پیشنهاد در انتظارِ «${prop.title}» (${formatJalali(other.date)}) وجود دارد.`,
        });
        found = true;
        break;
      }
      if (found) break;
    }
  }

  return matches;
}

/** Summarizes duplicate matches into one concise batch-level warning, or null if none. */
export function summarizeDuplicateBatchWarning(matches: Map<number, TradeDuplicateMatch>, totalIncluded: number): string | null {
  if (matches.size === 0) return null;
  const ledgerCount = [...matches.values()].filter((m) => m.kind !== "pending_proposal").length;
  const pendingCount = matches.size - ledgerCount;

  if (ledgerCount > 0 && ledgerCount === totalIncluded) {
    return ledgerCount === 1
      ? "هشدار ثبت تکراری: این معامله با تاریخ، تعداد و قیمت مشابه قبلاً در دفتر کل ثبت شده است. قبل از تأیید بررسی کنید."
      : `هشدار ثبت تکراری: هر ${formatNumberFa(ledgerCount)} معاملهٔ این فهرست قبلاً با مشخصات مشابه در دفتر کل ثبت شده‌اند. احتمالاً همین اسکرین‌شات را قبلاً ثبت کرده‌اید.`;
  }

  const parts: string[] = [];
  if (ledgerCount > 0) {
    parts.push(`${formatNumberFa(ledgerCount)} معامله با ردیف‌های ثبت‌شده در دفتر کل مشابه است`);
  }
  if (pendingCount > 0) {
    parts.push(`${formatNumberFa(pendingCount)} معامله در یک پیشنهاد در انتظار دیگر هم وجود دارد`);
  }
  return `هشدار ثبت تکراری: ${parts.join(" و ")}. قبل از تأیید، تیک ردیف‌های تکراری را بردارید یا پیشنهاد را رد کنید.`;
}
