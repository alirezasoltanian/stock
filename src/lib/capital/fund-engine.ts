import { distributeBigInt, xirr, type DatedCashFlow } from "./math";

/** Fixed-point unit scale: 1 unit = 1_000_000 micro-units (6 decimal places). */
export const UNITS_SCALE = 1_000_000n;

export type FundUnitEventInput = {
  id: string;
  capitalSourceId: string;
  date: string;
  seq: number;
  kind: "subscription" | "redemption" | "reversal";
  amountRial?: bigint;
  navPerUnitRial?: bigint;
  microUnits?: bigint;
  reversesEventId?: string;
  note?: string | null;
};

export type FundProblemCode =
  | "insufficient_units"
  | "reversal_target_missing"
  | "already_reversed"
  | "cannot_reverse_reversal";

export type FundProblem = {
  eventId: string;
  code: FundProblemCode;
};

export type FundTranche = {
  eventId: string;
  date: string;
  originalAmountRial: bigint;
  entryNavRial: bigint;
  originalMicroUnits: bigint;
  remainingMicroUnits: bigint;
  currentValueRial: bigint;
  pnlRial: bigint;
  returnPct: number | null;
  note?: string | null;
};

export type FundParticipant = {
  capitalSourceId: string;
  microUnits: bigint;
  ownershipShare: number;
  currentValueRial: bigint;
  totalSubscribedRial: bigint;
  totalRedeemedRial: bigint;
  netInvestedRial: bigint;
  netProfitRial: bigint;
  simpleReturnPct: number | null;
  xirr: number | null;
  tranches: FundTranche[];
};

export type FundReplayResult = {
  totalMicroUnits: bigint;
  currentNavPerUnitRial: bigint;
  currentNetWorthRial: bigint;
  participants: FundParticipant[];
  problems: FundProblem[];
};

export function parseUnitsToMicro(units: string): bigint {
  const cleaned = units.trim();
  const negative = cleaned.startsWith("-");
  const body = negative ? cleaned.slice(1) : cleaned;
  const [whole, frac = ""] = body.split(".");
  const paddedFrac = `${frac}000000`.slice(0, 6);
  const value = BigInt(whole || "0") * UNITS_SCALE + BigInt(paddedFrac);
  return negative ? -value : value;
}

export function formatMicroUnits(micro: bigint): string {
  const negative = micro < 0n;
  const abs = negative ? -micro : micro;
  const whole = abs / UNITS_SCALE;
  const frac = (abs % UNITS_SCALE).toString().padStart(6, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

export function computeMicroUnitsForAmount(amountRial: bigint, navPerUnitRial: bigint): bigint {
  if (navPerUnitRial <= 0n) throw new Error("NAV per unit must be positive");
  return (amountRial * UNITS_SCALE * 2n + navPerUnitRial) / (navPerUnitRial * 2n);
}

export function computeNavPerUnit(netWorthRial: bigint, totalMicroUnits: bigint, initialUnitPriceRial: bigint): bigint {
  if (totalMicroUnits <= 0n) return initialUnitPriceRial;
  if (netWorthRial <= 0n) return 0n;
  return (netWorthRial * UNITS_SCALE * 2n + totalMicroUnits) / (totalMicroUnits * 2n);
}

/**
 * Pure NAV / Unitization replay for a shared fund pool.
 * Reconstructs total units, current NAV, per-participant ownership & XIRR, and tranche-by-tranche growth.
 */
export function replayFund(
  events: FundUnitEventInput[],
  currentNetWorthRial: bigint,
  initialUnitPriceRial: bigint,
  asOfDate: string,
): FundReplayResult {
  const problems: FundProblem[] = [];
  const sorted = events.toSorted((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);

  const seen = new Map<string, FundUnitEventInput>();
  const reversed = new Set<string>();
  for (const event of sorted) {
    if (event.kind === "reversal") {
      const target = event.reversesEventId ? seen.get(event.reversesEventId) : undefined;
      if (!target) problems.push({ eventId: event.id, code: "reversal_target_missing" });
      else if (target.kind === "reversal") problems.push({ eventId: event.id, code: "cannot_reverse_reversal" });
      else if (reversed.has(target.id)) problems.push({ eventId: event.id, code: "already_reversed" });
      else reversed.add(target.id);
    }
    seen.set(event.id, event);
  }

  type WorkingParticipant = {
    capitalSourceId: string;
    microUnits: bigint;
    totalSubscribedRial: bigint;
    totalRedeemedRial: bigint;
    flows: DatedCashFlow[];
    tranches: {
      eventId: string;
      date: string;
      originalAmountRial: bigint;
      entryNavRial: bigint;
      originalMicroUnits: bigint;
      remainingMicroUnits: bigint;
      note?: string | null;
    }[];
  };

  const bySource = new Map<string, WorkingParticipant>();
  const ensure = (sourceId: string): WorkingParticipant => {
    let item = bySource.get(sourceId);
    if (!item) {
      item = {
        capitalSourceId: sourceId,
        microUnits: 0n,
        totalSubscribedRial: 0n,
        totalRedeemedRial: 0n,
        flows: [],
        tranches: [],
      };
      bySource.set(sourceId, item);
    }
    return item;
  };

  let totalMicroUnits = 0n;

  for (const event of sorted) {
    if (event.kind === "reversal" || reversed.has(event.id)) continue;
    const micro = event.microUnits ?? 0n;
    const amount = event.amountRial ?? 0n;
    const nav = event.navPerUnitRial ?? initialUnitPriceRial;
    const participant = ensure(event.capitalSourceId);

    if (event.kind === "subscription") {
      participant.microUnits += micro;
      participant.totalSubscribedRial += amount;
      participant.flows.push({ date: event.date, amount: -Number(amount) });
      participant.tranches.push({
        eventId: event.id,
        date: event.date,
        originalAmountRial: amount,
        entryNavRial: nav,
        originalMicroUnits: micro,
        remainingMicroUnits: micro,
        note: event.note,
      });
      totalMicroUnits += micro;
    } else if (event.kind === "redemption") {
      if (participant.microUnits < micro) {
        problems.push({ eventId: event.id, code: "insufficient_units" });
        continue;
      }
      participant.microUnits -= micro;
      participant.totalRedeemedRial += amount;
      participant.flows.push({ date: event.date, amount: Number(amount) });
      totalMicroUnits -= micro;

      // Consume participant tranches FIFO so remaining tranches reflect active capital accurately.
      let toRedeem = micro;
      for (const tranche of participant.tranches) {
        if (toRedeem <= 0n) break;
        const take = tranche.remainingMicroUnits < toRedeem ? tranche.remainingMicroUnits : toRedeem;
        tranche.remainingMicroUnits -= take;
        toRedeem -= take;
      }
    }
  }

  const currentNavPerUnitRial = computeNavPerUnit(currentNetWorthRial, totalMicroUnits, initialUnitPriceRial);
  const participantList = [...bySource.values()];
  const allocatedValues = distributeBigInt(
    currentNetWorthRial,
    participantList.map((item) => item.microUnits),
  );

  const participants: FundParticipant[] = participantList.map((item, idx) => {
    const currentValueRial = totalMicroUnits > 0n ? allocatedValues[idx] : 0n;
    const ownershipShare = totalMicroUnits > 0n ? Number(item.microUnits) / Number(totalMicroUnits) : 0;
    const netInvestedRial = item.totalSubscribedRial - item.totalRedeemedRial;
    const netProfitRial = currentValueRial + item.totalRedeemedRial - item.totalSubscribedRial;
    const simpleReturnPct = item.totalSubscribedRial > 0n ? Number(netProfitRial) / Number(item.totalSubscribedRial) : null;

    const xirrFlows: DatedCashFlow[] = [...item.flows];
    if (currentValueRial > 0n) xirrFlows.push({ date: asOfDate, amount: Number(currentValueRial) });

    const trancheValues = distributeBigInt(
      currentValueRial,
      item.tranches.map((tranche) => tranche.remainingMicroUnits),
    );
    const tranches: FundTranche[] = item.tranches.map((tranche, tIdx) => {
      const value = item.microUnits > 0n ? trancheValues[tIdx] : 0n;
      const remainingCost =
        tranche.originalMicroUnits > 0n
          ? (tranche.originalAmountRial * tranche.remainingMicroUnits) / tranche.originalMicroUnits
          : 0n;
      const pnl = value - remainingCost;
      const returnPct = remainingCost > 0n ? Number(pnl) / Number(remainingCost) : null;
      return {
        ...tranche,
        currentValueRial: value,
        pnlRial: pnl,
        returnPct,
      };
    });

    return {
      capitalSourceId: item.capitalSourceId,
      microUnits: item.microUnits,
      ownershipShare,
      currentValueRial,
      totalSubscribedRial: item.totalSubscribedRial,
      totalRedeemedRial: item.totalRedeemedRial,
      netInvestedRial,
      netProfitRial,
      simpleReturnPct,
      xirr: xirr(xirrFlows),
      tranches,
    };
  });

  participants.sort((a, b) => (b.currentValueRial > a.currentValueRial ? 1 : b.currentValueRial < a.currentValueRial ? -1 : 0));

  return {
    totalMicroUnits,
    currentNavPerUnitRial,
    currentNetWorthRial,
    participants,
    problems,
  };
}
