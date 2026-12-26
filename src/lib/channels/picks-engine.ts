import type { SignalDailyQuote } from "./engine";
import {
  isQuoteAfterSignal,
  marketSessionHours,
  tehranClock,
  type SignalInstrumentMeta,
} from "./market-rules";

export type IndexDailyPoint = {
  tradeDate: string;
  value: number;
};

export type PickStance = "bullish" | "bearish";

export type PickVerdict = "strong_win" | "market_ride" | "defensive" | "loss" | "awaiting_market";

export const PICK_STANCE_LABELS: Record<PickStance, string> = {
  bullish: "معرفی مثبت",
  bearish: "هشدار منفی",
};

export const PICK_VERDICT_LABELS: Record<PickVerdict, string> = {
  strong_win: "موفقیت کامل",
  market_ride: "همراه با بازار",
  defensive: "دفاعی (بهتر از شاخص)",
  loss: "ناموفق",
  awaiting_market: "در انتظار بازار",
};

export const PICK_HORIZONS = {
  short: 5,
  medium: 20,
  long: 60,
} as const;

export type PickCheckpoint = {
  sessions: number;
  tradeDate: string;
  refPriceRial: bigint;
  netReturnPercent: number;
  indexReturnPercent: number | null;
  alphaPercent: number | null;
  locked: boolean;
};

export type PickEvaluation = {
  evaluated: boolean;
  verdict: PickVerdict;
  baselinePriceRial: bigint | null;
  baselineDate: string | null;
  sessionsElapsed: number;
  primaryHorizon: "20d" | "live" | null;
  netReturnPercent: number | null;
  indexReturnPercent: number | null;
  alphaPercent: number | null;
  horizon5d: PickCheckpoint | null;
  horizon20d: PickCheckpoint | null;
  horizon60d: PickCheckpoint | null;
  live: PickCheckpoint | null;
};

export type PickScoreInput = {
  id: string;
  itemId: string;
  sourceId: string | null;
  sourceName: string;
  symbol: string;
  stance: PickStance;
  baselinePriceRial: bigint | null;
  active: boolean;
  publishedAt: Date;
  instrument?: SignalInstrumentMeta | null;
};

export type PickBasketEvaluation = {
  itemId: string;
  totalPicks: number;
  evaluatedPicks: number;
  pendingPicks: number;
  winningPicks: number;
  alphaBeatPicks: number;
  strongWinPicks: number;
  verdict: PickVerdict;
  netReturnPercent: number | null;
  indexReturnPercent: number | null;
  alphaPercent: number | null;
  horizon5dReturnPercent: number | null;
  horizon20dReturnPercent: number | null;
  horizon60dReturnPercent: number | null;
  picks: (PickScoreInput & { evaluation: PickEvaluation })[];
};

export type WatchlistSourceScorecard = {
  sourceId: string;
  sourceName: string;
  totalBaskets: number;
  totalPicks: number;
  evaluatedBaskets: number;
  pendingBaskets: number;
  hitRate: number | null;
  alphaHitRate: number | null;
  strongWinRate: number | null;
  avgReturnPercent: number | null;
  avgAlphaPercent: number | null;
  /** Bayesian-shrunk alpha (or net return fallback) with a neutral prior so small samples do not dominate ranking. */
  confidenceScore: number | null;
};

export type PickMarketContext = {
  quotesBySymbol?: Map<string, SignalDailyQuote[]>;
  latestPrices?: Map<string, bigint>;
  instrumentBySymbol?: Map<string, SignalInstrumentMeta>;
  indexSeries?: IndexDailyPoint[];
  now?: Date;
};

const ROUND_TRIP_COST = 0.0125;
const PRIOR_BASKETS = 3;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function quotePrice(q: SignalDailyQuote): bigint {
  return q.closeRial > 0n ? q.closeRial : q.lastRial;
}

function findIndexAtOrBefore(sortedIndex: IndexDailyPoint[] | null, targetDate: string, strictlyBefore = false): number | null {
  if (!sortedIndex || sortedIndex.length === 0) return null;
  let found: number | null = null;
  for (const pt of sortedIndex) {
    const ok = strictlyBefore ? pt.tradeDate < targetDate : pt.tradeDate <= targetDate;
    if (ok) {
      if (Number.isFinite(pt.value) && pt.value > 0) found = pt.value;
    } else {
      break;
    }
  }
  return found;
}

export function classifyPickVerdict(netReturnPercent: number, alphaPercent: number | null): PickVerdict {
  if (netReturnPercent > 0) {
    return alphaPercent === null || alphaPercent > 0 ? "strong_win" : "market_ride";
  }
  return alphaPercent !== null && alphaPercent > 0 ? "defensive" : "loss";
}

function computeCheckpoint(input: {
  stance: PickStance;
  baselinePriceRial: bigint;
  baseIndexValue: number | null;
  quote: SignalDailyQuote;
  sessions: number;
  locked: boolean;
  sortedIndex: IndexDailyPoint[] | null;
  useIndex: boolean;
}): PickCheckpoint | null {
  const refPrice = quotePrice(input.quote);
  if (refPrice <= 0n || input.baselinePriceRial <= 0n) return null;

  const stockRaw = Number(refPrice - input.baselinePriceRial) / Number(input.baselinePriceRial);
  const netRaw = input.stance === "bullish" ? stockRaw - ROUND_TRIP_COST : -stockRaw;

  let indexReturnPercent: number | null = null;
  let alphaPercent: number | null = null;
  if (input.useIndex && input.baseIndexValue && input.baseIndexValue > 0) {
    const targetIndex = findIndexAtOrBefore(input.sortedIndex, input.quote.tradeDate, false);
    if (targetIndex && targetIndex > 0) {
      const idxRaw = (targetIndex - input.baseIndexValue) / input.baseIndexValue;
      const alphaRaw = input.stance === "bullish" ? netRaw - idxRaw : netRaw + idxRaw;
      indexReturnPercent = round2(idxRaw * 100);
      alphaPercent = round2(alphaRaw * 100);
    }
  }

  return {
    sessions: input.sessions,
    tradeDate: input.quote.tradeDate,
    refPriceRial: refPrice,
    netReturnPercent: round2(netRaw * 100),
    indexReturnPercent,
    alphaPercent,
    locked: input.locked,
  };
}

function emptyPickEvaluation(baselinePriceRial: bigint | null = null, baselineDate: string | null = null): PickEvaluation {
  return {
    evaluated: false,
    verdict: "awaiting_market",
    baselinePriceRial,
    baselineDate,
    sessionsElapsed: 0,
    primaryHorizon: null,
    netReturnPercent: null,
    indexReturnPercent: null,
    alphaPercent: null,
    horizon5d: null,
    horizon20d: null,
    horizon60d: null,
    live: null,
  };
}

/**
 * Evaluates a single watchlist/recommendation pick using fixed trading-session checkpoints (5 / 20 / 60 sessions)
 * and TEDPIX relative alpha, respecting Iranian market session hours and round-trip friction.
 */
export function evaluatePick(
  pick: Pick<PickScoreInput, "stance" | "baselinePriceRial" | "publishedAt" | "instrument">,
  input: {
    quotes?: SignalDailyQuote[];
    latestPrice?: bigint | null;
    instrument?: SignalInstrumentMeta | null;
    indexSeries?: IndexDailyPoint[];
    now?: Date;
  } = {},
): PickEvaluation {
  const inst = input.instrument ?? pick.instrument ?? null;
  const now = input.now ?? new Date();
  const pub = tehranClock(pick.publishedAt);
  const session = marketSessionHours(inst);
  const useIndex = !session.trades24x7;

  const sortedQuotes =
    input.quotes && input.quotes.length > 0
      ? [...input.quotes].toSorted((a, b) => a.tradeDate.localeCompare(b.tradeDate))
      : null;
  const sortedIndex =
    input.indexSeries && input.indexSeries.length > 0
      ? [...input.indexSeries].toSorted((a, b) => a.tradeDate.localeCompare(b.tradeDate))
      : null;

  if (sortedQuotes) {
    let pubQuote: SignalDailyQuote | null = null;
    let priorQuote: SignalDailyQuote | null = null;
    for (const q of sortedQuotes) {
      if (q.tradeDate < pub.date) {
        priorQuote = q;
        pubQuote = q;
      } else if (q.tradeDate === pub.date) {
        pubQuote = q;
      } else {
        break;
      }
    }

    const postedBeforeOpen = !session.trades24x7 && !pub.isWeekend && pub.minuteOfDay < session.openMinute;
    let postQuotes = sortedQuotes.filter((q) => isQuoteAfterSignal(q.tradeDate, pick.publishedAt, inst, now));

    let baselinePrice = pick.baselinePriceRial && pick.baselinePriceRial > 0n ? pick.baselinePriceRial : null;
    let baselineDate: string | null = null;
    let indexStrictlyBefore = false;

    if (baselinePrice) {
      if (postedBeforeOpen) {
        baselineDate = priorQuote?.tradeDate ?? pub.date;
        indexStrictlyBefore = !priorQuote;
      } else {
        baselineDate = pubQuote?.tradeDate ?? pub.date;
      }
    } else if (pubQuote) {
      if (postedBeforeOpen && pubQuote.tradeDate === pub.date && pubQuote.yesterdayRial > 0n) {
        baselinePrice = pubQuote.yesterdayRial;
        baselineDate = priorQuote?.tradeDate ?? pub.date;
        indexStrictlyBefore = !priorQuote;
      } else {
        const p = quotePrice(pubQuote);
        if (p > 0n) {
          baselinePrice = p;
          baselineDate = pubQuote.tradeDate;
        }
      }
    } else if (postQuotes.length > 0) {
      // Halted or missing prior history: anchor baseline on the first trading session after publication.
      const first = postQuotes[0];
      const p = quotePrice(first);
      if (p > 0n) {
        baselinePrice = p;
        baselineDate = first.tradeDate;
        postQuotes = postQuotes.slice(1);
      }
    }

    if (!baselinePrice || baselinePrice <= 0n || postQuotes.length === 0) {
      return emptyPickEvaluation(baselinePrice, baselineDate);
    }

    const baseIndexValue =
      useIndex && baselineDate ? findIndexAtOrBefore(sortedIndex, baselineDate, indexStrictlyBefore) : null;

    const makeCp = (idx: number, locked: boolean) =>
      computeCheckpoint({
        stance: pick.stance,
        baselinePriceRial: baselinePrice!,
        baseIndexValue,
        quote: postQuotes[idx],
        sessions: idx + 1,
        locked,
        sortedIndex,
        useIndex,
      });

    const horizon5d = postQuotes.length >= PICK_HORIZONS.short ? makeCp(PICK_HORIZONS.short - 1, true) : null;
    const horizon20d = postQuotes.length >= PICK_HORIZONS.medium ? makeCp(PICK_HORIZONS.medium - 1, true) : null;
    const horizon60d = postQuotes.length >= PICK_HORIZONS.long ? makeCp(PICK_HORIZONS.long - 1, true) : null;
    const live = makeCp(postQuotes.length - 1, false);
    if (!live) return emptyPickEvaluation(baselinePrice, baselineDate);

    const primary = horizon20d ?? live;
    const primaryHorizon: "20d" | "live" = horizon20d ? "20d" : "live";

    return {
      evaluated: true,
      verdict: classifyPickVerdict(primary.netReturnPercent, primary.alphaPercent),
      baselinePriceRial: baselinePrice,
      baselineDate,
      sessionsElapsed: postQuotes.length,
      primaryHorizon,
      netReturnPercent: primary.netReturnPercent,
      indexReturnPercent: primary.indexReturnPercent,
      alphaPercent: primary.alphaPercent,
      horizon5d,
      horizon20d,
      horizon60d,
      live,
    };
  }

  // Fallback when caller only passed a latest price map without daily history.
  const baselinePrice = pick.baselinePriceRial && pick.baselinePriceRial > 0n ? pick.baselinePriceRial : null;
  const latestPrice = input.latestPrice ?? null;
  if (!baselinePrice || !latestPrice || latestPrice <= 0n) {
    return emptyPickEvaluation(baselinePrice, pub.date);
  }

  const cur = tehranClock(now);
  if (!session.trades24x7 && cur.date <= pub.date) {
    if (cur.date < pub.date || pub.isWeekend || pub.minuteOfDay >= session.closeMinute || cur.minuteOfDay < session.closeMinute) {
      return emptyPickEvaluation(baselinePrice, pub.date);
    }
  }

  const stockRaw = Number(latestPrice - baselinePrice) / Number(baselinePrice);
  const netRaw = pick.stance === "bullish" ? stockRaw - ROUND_TRIP_COST : -stockRaw;
  const netReturnPercent = round2(netRaw * 100);
  const live: PickCheckpoint = {
    sessions: 1,
    tradeDate: cur.date,
    refPriceRial: latestPrice,
    netReturnPercent,
    indexReturnPercent: null,
    alphaPercent: null,
    locked: false,
  };

  return {
    evaluated: true,
    verdict: classifyPickVerdict(netReturnPercent, null),
    baselinePriceRial: baselinePrice,
    baselineDate: pub.date,
    sessionsElapsed: 1,
    primaryHorizon: "live",
    netReturnPercent,
    indexReturnPercent: null,
    alphaPercent: null,
    horizon5d: null,
    horizon20d: null,
    horizon60d: null,
    live,
  };
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return round2(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/** Evaluates all active picks on a single channel post as an equal-weight basket. */
export function evaluatePickBasket(
  itemId: string,
  picks: PickScoreInput[],
  market?: PickMarketContext,
): PickBasketEvaluation {
  const activePicks = picks.filter((p) => p.active);
  const evaluatedRows = activePicks.map((p) => {
    const evaluation = evaluatePick(p, {
      quotes: market?.quotesBySymbol?.get(p.symbol),
      latestPrice: market?.latestPrices?.get(p.symbol) ?? null,
      instrument: p.instrument ?? market?.instrumentBySymbol?.get(p.symbol) ?? null,
      indexSeries: market?.indexSeries,
      now: market?.now,
    });
    return { ...p, evaluation };
  });

  const done = evaluatedRows.filter((r) => r.evaluation.evaluated && r.evaluation.netReturnPercent !== null);
  const netReturns = done.map((r) => r.evaluation.netReturnPercent!);
  const indexReturns = done.flatMap((r) => (r.evaluation.indexReturnPercent !== null ? [r.evaluation.indexReturnPercent] : []));
  const alphas = done.flatMap((r) => (r.evaluation.alphaPercent !== null ? [r.evaluation.alphaPercent] : []));

  const h5 = done.flatMap((r) => (r.evaluation.horizon5d ? [r.evaluation.horizon5d.netReturnPercent] : []));
  const h20 = done.flatMap((r) => (r.evaluation.horizon20d ? [r.evaluation.horizon20d.netReturnPercent] : []));
  const h60 = done.flatMap((r) => (r.evaluation.horizon60d ? [r.evaluation.horizon60d.netReturnPercent] : []));

  const netReturnPercent = mean(netReturns);
  const indexReturnPercent = mean(indexReturns);
  const alphaPercent = mean(alphas);

  return {
    itemId,
    totalPicks: activePicks.length,
    evaluatedPicks: done.length,
    pendingPicks: activePicks.length - done.length,
    winningPicks: done.filter((r) => r.evaluation.netReturnPercent! > 0).length,
    alphaBeatPicks: done.filter((r) => r.evaluation.alphaPercent !== null && r.evaluation.alphaPercent > 0).length,
    strongWinPicks: done.filter((r) => r.evaluation.verdict === "strong_win").length,
    verdict: netReturnPercent === null ? "awaiting_market" : classifyPickVerdict(netReturnPercent, alphaPercent),
    netReturnPercent,
    indexReturnPercent,
    alphaPercent,
    horizon5dReturnPercent: mean(h5),
    horizon20dReturnPercent: mean(h20),
    horizon60dReturnPercent: mean(h60),
    picks: evaluatedRows,
  };
}

/**
 * Computes per-channel watchlist/recommendation scorecards using equal-weight post baskets,
 * TEDPIX relative alpha, and Bayesian shrinkage for sample-size fairness.
 */
export function computeWatchlistScorecards(
  picks: PickScoreInput[],
  market?: PickMarketContext,
): WatchlistSourceScorecard[] {
  const bySourceAndItem = new Map<string, { name: string; byItem: Map<string, PickScoreInput[]> }>();

  for (const pick of picks) {
    if (!pick.active || !pick.sourceId) continue;
    let sourceBucket = bySourceAndItem.get(pick.sourceId);
    if (!sourceBucket) {
      sourceBucket = { name: pick.sourceName, byItem: new Map() };
      bySourceAndItem.set(pick.sourceId, sourceBucket);
    }
    const list = sourceBucket.byItem.get(pick.itemId) ?? [];
    list.push(pick);
    sourceBucket.byItem.set(pick.itemId, list);
  }

  const cards: WatchlistSourceScorecard[] = [];
  for (const [sourceId, sourceBucket] of bySourceAndItem) {
    let totalPicks = 0;
    let evaluatedBaskets = 0;
    let pendingBaskets = 0;
    let returnWins = 0;
    let strongWins = 0;
    let returnSum = 0;
    let alphaEvaluated = 0;
    let alphaWins = 0;
    let alphaSum = 0;

    for (const [itemId, itemPicks] of sourceBucket.byItem) {
      const basket = evaluatePickBasket(itemId, itemPicks, market);
      if (basket.totalPicks === 0) continue;
      totalPicks += basket.totalPicks;

      if (basket.evaluatedPicks > 0 && basket.netReturnPercent !== null) {
        evaluatedBaskets++;
        returnSum += basket.netReturnPercent;
        if (basket.netReturnPercent > 0) returnWins++;
        if (basket.verdict === "strong_win") strongWins++;
        if (basket.alphaPercent !== null) {
          alphaEvaluated++;
          alphaSum += basket.alphaPercent;
          if (basket.alphaPercent > 0) alphaWins++;
        }
      } else {
        pendingBaskets++;
      }
    }

    const totalBaskets = evaluatedBaskets + pendingBaskets;
    if (totalBaskets === 0) continue;

    const confidenceScore =
      alphaEvaluated > 0
        ? round2(alphaSum / (alphaEvaluated + PRIOR_BASKETS))
        : evaluatedBaskets > 0
          ? round2(returnSum / (evaluatedBaskets + PRIOR_BASKETS))
          : null;

    cards.push({
      sourceId,
      sourceName: sourceBucket.name,
      totalBaskets,
      totalPicks,
      evaluatedBaskets,
      pendingBaskets,
      hitRate: evaluatedBaskets > 0 ? round3(returnWins / evaluatedBaskets) : null,
      alphaHitRate: alphaEvaluated > 0 ? round3(alphaWins / alphaEvaluated) : null,
      strongWinRate: evaluatedBaskets > 0 ? round3(strongWins / evaluatedBaskets) : null,
      avgReturnPercent: evaluatedBaskets > 0 ? round2(returnSum / evaluatedBaskets) : null,
      avgAlphaPercent: alphaEvaluated > 0 ? round2(alphaSum / alphaEvaluated) : null,
      confidenceScore,
    });
  }

  return cards.toSorted(
    (a, b) =>
      (b.confidenceScore ?? -999) - (a.confidenceScore ?? -999) ||
      (b.avgReturnPercent ?? -999) - (a.avgReturnPercent ?? -999) ||
      b.totalBaskets - a.totalBaskets,
  );
}
