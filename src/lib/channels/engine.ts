import type { BaleMessage } from "@/lib/bale/client";

import {
  countTradingSessions,
  dailyPriceBandPercent,
  isQuoteAfterSignal,
  isReturnPlausibleForBand,
  marketSessionHours,
  tehranClock,
  type SignalInstrumentMeta,
} from "./market-rules";

export type ExtractedForwardSource = {
  externalKey: string;
  name: string;
  origin: "bale_channel" | "bale_user" | "telegram_copy" | "manual";
  username: string | null;
};

export type BranchAllocationMode = "percent_of_equity" | "fixed_amount" | "risk_based";

export const ALLOCATION_MODE_LABELS: Record<BranchAllocationMode, string> = {
  percent_of_equity: "درصد از ارزش شاخه (پیشنهادی)",
  fixed_amount: "مبلغ ثابت ریالی برای هر سیگنال",
  risk_based: "بر اساس درصد ریسک و حد ضرر",
};

export const ITEM_KIND_LABELS = {
  signal_buy: "سیگنال خرید",
  signal_sell: "سیگنال فروش",
  analysis: "تحلیل",
  news: "خبر",
  noise: "نویز / تبلیغ",
} as const;

const HANDLE_RE = /@([a-zA-Z][a-zA-Z0-9_]{3,31})/g;
const TAG_RE = /#([\u0600-\u06FFa-zA-Z0-9_]{2,32})/;
const STRUCTURED_SRC_RE = /(?:^|\n)\s*#src:\s*([^\n]+)/i;

function parseStructuredSource(text: string): ExtractedForwardSource | null {
  const match = STRUCTURED_SRC_RE.exec(text);
  if (!match) return null;
  const parts = match[1]
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  let username: string | null = null;
  let externalId: string | null = null;
  let title: string | null = null;

  for (const part of parts) {
    if (!username && /^@[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(part)) {
      username = part.slice(1);
    } else if (!externalId && /^tg:-?\d+$/.test(part)) {
      externalId = part.toLowerCase();
    } else if (!title) {
      title = part;
    }
  }

  const name = title || (username ? `@${username}` : externalId ?? "کانال تلگرام");
  const externalKey = externalId
    ? externalId
    : username
      ? `handle:${username.toLowerCase()}`
      : `tg_name:${name.toLowerCase()}`;

  return {
    externalKey,
    name,
    origin: "telegram_copy",
    username,
  };
}

/** Identifies the original analyst or channel from structured #src tags, Bale forward metadata, or copied Telegram text. */
export function extractForwardSource(message: Partial<Pick<BaleMessage, "forward_from_chat" | "forward_from" | "text" | "caption">>): ExtractedForwardSource {
  const text = (message.text ?? message.caption ?? "").trim();

  // 1. Explicit structured bridge header (e.g. from Telegram Serverless tgcloud bridge)
  const structured = parseStructuredSource(text);
  if (structured) return structured;

  const handles = [...text.matchAll(HANDLE_RE)].map((m) => m[1]);
  const signature = handles.at(-1);

  if (message.forward_from_chat) {
    const chat = message.forward_from_chat;
    // If forwarded via a personal relay channel (e.g. CopyToBaleBot -> replys) and the post ends with a different @handle, use that original channel.
    if (signature && signature.toLowerCase() !== (chat.username ?? "").toLowerCase()) {
      return {
        externalKey: `handle:${signature.toLowerCase()}`,
        name: `@${signature}`,
        origin: "telegram_copy",
        username: signature,
      };
    }
    const name = (chat.title || (chat.username ? `@${chat.username}` : `کانال ${chat.id}`)).trim();
    return {
      externalKey: `bale_chat:${chat.id}`,
      name,
      origin: "bale_channel",
      username: chat.username ?? null,
    };
  }
  if (message.forward_from) {
    const user = message.forward_from;
    const full = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
    const name = full || (user.username ? `@${user.username}` : `کاربر ${user.id}`);
    return {
      externalKey: `bale_user:${user.id}`,
      name,
      origin: "bale_user",
      username: user.username ?? null,
    };
  }
  if (signature) {
    return {
      externalKey: `handle:${signature.toLowerCase()}`,
      name: `@${signature}`,
      origin: "telegram_copy",
      username: signature,
    };
  }
  const tag = TAG_RE.exec(text)?.[1];
  if (tag) {
    return {
      externalKey: `tag:${tag.toLowerCase()}`,
      name: `#${tag}`,
      origin: "manual",
      username: null,
    };
  }
  return {
    externalKey: "manual:unknown",
    name: "منبع نامشخص",
    origin: "manual",
    username: null,
  };
}

/** Computes virtual buy share count for a shadow branch using its allocation policy, capped by available cash. */
export function computeVirtualQuantity(input: {
  allocationMode: BranchAllocationMode;
  allocationValue: bigint;
  branchEquityRial: bigint;
  branchCashRial: bigint;
  priceRial: bigint;
  stopLossRial?: bigint | null;
}): bigint {
  const { allocationMode, allocationValue, branchEquityRial, branchCashRial, priceRial, stopLossRial } = input;
  if (priceRial <= 0n || branchCashRial < priceRial || allocationValue <= 0n) return 0n;

  const maxAffordable = branchCashRial / priceRial;

  if (allocationMode === "fixed_amount") {
    const budget = allocationValue < branchCashRial ? allocationValue : branchCashRial;
    return budget / priceRial;
  }

  if (allocationMode === "risk_based" && stopLossRial && stopLossRial > 0n && stopLossRial < priceRial && branchEquityRial > 0n) {
    const riskBudget = (branchEquityRial * allocationValue) / 100n;
    const perShareRisk = priceRial - stopLossRial;
    const riskQty = riskBudget / perShareRisk;
    return riskQty < maxAffordable ? riskQty : maxAffordable;
  }

  // percent_of_equity (or risk_based fallback when no stop-loss is given -> default 10%)
  const pct = allocationMode === "percent_of_equity" ? allocationValue : 10n;
  const base = branchEquityRial > 0n ? branchEquityRial : branchCashRial;
  const targetBudget = (base * pct) / 100n;
  const budget = targetBudget < branchCashRial ? targetBudget : branchCashRial;
  return budget / priceRial;
}

export type BaseBranchPosition = {
  insCode: string | null;
  symbol: string;
  quantity: bigint;
  avgPriceRial: bigint;
};

export type BranchActionInput = {
  side: "buy" | "sell";
  insCode: string | null;
  symbol: string;
  quantity: bigint;
  priceRial: bigint;
  occurredOn: string;
};

const BUY_FEE_BPS = 37n; // ~0.3712% Iran stock buy commission
const SELL_COST_BPS = 88n; // ~0.88% Iran stock sell commission + tax

export function evaluateBranch(input: {
  baseCashRial: bigint;
  basePositions: BaseBranchPosition[];
  actions: BranchActionInput[];
  pricesBySymbol: Map<string, bigint>;
}) {
  const positions = new Map<string, { insCode: string | null; symbol: string; quantity: bigint; avgPriceRial: bigint }>();
  let initialNetWorthRial = input.baseCashRial;
  let doNothingNetWorthRial = input.baseCashRial;

  for (const pos of input.basePositions) {
    if (pos.quantity <= 0n) continue;
    positions.set(pos.symbol, { ...pos });
    initialNetWorthRial += pos.quantity * pos.avgPriceRial;
    const currentPrice = input.pricesBySymbol.get(pos.symbol) ?? pos.avgPriceRial;
    doNothingNetWorthRial += pos.quantity * currentPrice;
  }

  let cashRial = input.baseCashRial;
  const ordered = [...input.actions].toSorted((a, b) => a.occurredOn.localeCompare(b.occurredOn));

  for (const action of ordered) {
    const gross = action.quantity * action.priceRial;
    if (action.side === "buy") {
      const fee = (gross * BUY_FEE_BPS) / 10_000n;
      cashRial -= gross + fee;
      const existing = positions.get(action.symbol);
      if (existing) {
        const totalQty = existing.quantity + action.quantity;
        const totalCost = existing.quantity * existing.avgPriceRial + gross + fee;
        positions.set(action.symbol, {
          insCode: existing.insCode ?? action.insCode,
          symbol: action.symbol,
          quantity: totalQty,
          avgPriceRial: totalQty > 0n ? totalCost / totalQty : action.priceRial,
        });
      } else {
        positions.set(action.symbol, {
          insCode: action.insCode,
          symbol: action.symbol,
          quantity: action.quantity,
          avgPriceRial: (gross + fee) / action.quantity,
        });
      }
    } else {
      const existing = positions.get(action.symbol);
      if (!existing || existing.quantity <= 0n) continue;
      const sellQty = action.quantity < existing.quantity ? action.quantity : existing.quantity;
      const sellGross = sellQty * action.priceRial;
      const sellCost = (sellGross * SELL_COST_BPS) / 10_000n;
      cashRial += sellGross - sellCost;
      const remaining = existing.quantity - sellQty;
      if (remaining > 0n) {
        positions.set(action.symbol, { ...existing, quantity: remaining });
      } else {
        positions.delete(action.symbol);
      }
    }
  }

  let holdingsValueRial = 0n;
  const evaluatedPositions = [...positions.values()].map((pos) => {
    const priceRial = input.pricesBySymbol.get(pos.symbol) ?? pos.avgPriceRial;
    const valueRial = pos.quantity * priceRial;
    holdingsValueRial += valueRial;
    return { ...pos, priceRial, valueRial };
  });

  const netWorthRial = cashRial + holdingsValueRial;
  const returnPercent =
    initialNetWorthRial > 0n ? (Number(netWorthRial - initialNetWorthRial) / Number(initialNetWorthRial)) * 100 : 0;
  const doNothingReturnPercent =
    initialNetWorthRial > 0n ? (Number(doNothingNetWorthRial - initialNetWorthRial) / Number(initialNetWorthRial)) * 100 : 0;
  const alphaVsDoNothingPercent = returnPercent - doNothingReturnPercent;

  return {
    initialNetWorthRial,
    cashRial,
    holdingsValueRial,
    netWorthRial,
    returnPercent: Math.round(returnPercent * 100) / 100,
    doNothingNetWorthRial,
    doNothingReturnPercent: Math.round(doNothingReturnPercent * 100) / 100,
    alphaVsDoNothingPercent: Math.round(alphaVsDoNothingPercent * 100) / 100,
    positions: evaluatedPositions,
  };
}

export type SignalDailyQuote = {
  tradeDate: string;
  closeRial: bigint;
  lastRial: bigint;
  yesterdayRial: bigint;
  lowRial?: bigint | null;
  highRial?: bigint | null;
};

export type SignalLifecycleStatus = "waiting_entry" | "awaiting_market" | "open" | "hit_target" | "hit_stop" | "closed";

export type SignalEntryMode = "immediate" | "limit_below" | "limit_above";

export type SignalEvaluation = {
  status: SignalLifecycleStatus;
  evaluated: boolean;
  entryMode: SignalEntryMode;
  activatedOn: string | null;
  refPriceRial: bigint | null;
  netReturnPercent: number | null;
  rawReturn: number | null;
  dailyBandPercent: number | null;
};

export type SignalScoreItem = {
  id: string;
  sourceId: string | null;
  sourceName: string;
  kind: "signal_buy" | "signal_sell" | "analysis" | "news" | "noise";
  primarySymbol: string | null;
  entryPriceRial: bigint | null;
  targetPriceRial: bigint | null;
  stopLossRial: bigint | null;
  outcomeStatus: "open" | "hit_target" | "hit_stop" | "closed";
  outcomePriceRial: bigint | null;
  publishedAt: Date;
  instrument?: SignalInstrumentMeta | null;
};

export type ScorecardMarketContext = {
  /** Chronologically sorted daily quotes per normalized symbol (from price_daily). */
  quotesBySymbol?: Map<string, SignalDailyQuote[]>;
  /** Instrument metadata per normalized symbol for market hours and daily price bands. */
  instrumentBySymbol?: Map<string, SignalInstrumentMeta>;
  now?: Date;
};

export type SourceScorecard = {
  sourceId: string;
  sourceName: string;
  totalSignals: number;
  buySignals: number;
  sellSignals: number;
  evaluatedSignals: number;
  pendingSignals: number;
  waitingEntrySignals: number;
  hitRate: number | null;
  avgReturnPercent: number | null;
  profitFactor: number | null;
  targetsHit: number;
  stopsHit: number;
  flipFlopCount: number;
};

const ROUND_TRIP_COST = 0.0125;
const FLIP_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const ENTRY_TOLERANCE = 0.005;

function positivePrices(values: (bigint | null | undefined)[]): bigint[] {
  return values.filter((v): v is bigint => v != null && v > 0n);
}

function minBigint(values: bigint[]): bigint {
  let out = values[0];
  for (let i = 1; i < values.length; i++) if (values[i] < out) out = values[i];
  return out;
}

function maxBigint(values: bigint[]): bigint {
  let out = values[0];
  for (let i = 1; i < values.length; i++) if (values[i] > out) out = values[i];
  return out;
}

function quoteLow(q: SignalDailyQuote): bigint {
  const vals = positivePrices([q.lowRial, q.lastRial, q.closeRial]);
  return vals.length > 0 ? minBigint(vals) : 0n;
}

function quoteHigh(q: SignalDailyQuote): bigint {
  const vals = positivePrices([q.highRial, q.lastRial, q.closeRial]);
  return vals.length > 0 ? maxBigint(vals) : 0n;
}

function computeRawSignalReturn(kind: "signal_buy" | "signal_sell", entryPriceRial: bigint, refPriceRial: bigint): number {
  return kind === "signal_buy"
    ? Number(refPriceRial - entryPriceRial) / Number(entryPriceRial) - ROUND_TRIP_COST
    : Number(entryPriceRial - refPriceRial) / Number(entryPriceRial);
}

/**
 * Evaluates a single buy/sell signal respecting Iranian market trading hours,
 * conditional pullback/breakout entry levels (`waiting_entry`), and daily price limits (دامنه نوسان).
 */
export function evaluateSignalLifecycle(
  sig: Pick<
    SignalScoreItem,
    "kind" | "entryPriceRial" | "outcomeStatus" | "outcomePriceRial" | "publishedAt" | "instrument" | "primarySymbol"
  >,
  input: {
    quotes?: SignalDailyQuote[];
    latestPrice?: bigint | null;
    instrument?: SignalInstrumentMeta | null;
    now?: Date;
  } = {},
): SignalEvaluation {
  const inst = input.instrument ?? sig.instrument ?? null;
  const now = input.now ?? new Date();
  const band = dailyPriceBandPercent(inst);
  const dailyBandPercent = band === null ? null : Math.round(band * 100);

  if (sig.kind !== "signal_buy" && sig.kind !== "signal_sell") {
    return {
      status: "closed",
      evaluated: false,
      entryMode: "immediate",
      activatedOn: null,
      refPriceRial: null,
      netReturnPercent: null,
      rawReturn: null,
      dailyBandPercent,
    };
  }

  if (!sig.entryPriceRial || sig.entryPriceRial <= 0n) {
    return {
      status: "awaiting_market",
      evaluated: false,
      entryMode: "immediate",
      activatedOn: null,
      refPriceRial: null,
      netReturnPercent: null,
      rawReturn: null,
      dailyBandPercent,
    };
  }

  // Already resolved signal (hit_target / hit_stop / closed) with locked outcome price
  if (sig.outcomeStatus !== "open" && sig.outcomePriceRial && sig.outcomePriceRial > 0n) {
    const rawReturn = computeRawSignalReturn(sig.kind, sig.entryPriceRial, sig.outcomePriceRial);
    return {
      status: sig.outcomeStatus,
      evaluated: true,
      entryMode: "immediate",
      activatedOn: tehranClock(sig.publishedAt).date,
      refPriceRial: sig.outcomePriceRial,
      netReturnPercent: Math.round(rawReturn * 10_000) / 100,
      rawReturn,
      dailyBandPercent,
    };
  }

  const pub = tehranClock(sig.publishedAt);
  const session = marketSessionHours(inst);
  const sortedQuotes =
    input.quotes && input.quotes.length > 0
      ? [...input.quotes].toSorted((a, b) => a.tradeDate.localeCompare(b.tradeDate))
      : null;

  if (sortedQuotes) {
    // 1. Identify market price at publication to classify immediate vs conditional pullback/breakout entry.
    let pubQuote: SignalDailyQuote | null = null;
    for (const q of sortedQuotes) {
      if (q.tradeDate <= pub.date) pubQuote = q;
      else break;
    }

    let entryMode: SignalEntryMode = "immediate";
    if (pubQuote) {
      let refLow: bigint | null = null;
      let refHigh: bigint | null = null;

      if (!session.trades24x7 && pubQuote.tradeDate === pub.date && !pub.isWeekend && pub.minuteOfDay < session.openMinute && pubQuote.yesterdayRial > 0n) {
        // Posted before today's open: yesterday's close was the live reference price.
        refLow = pubQuote.yesterdayRial;
        refHigh = pubQuote.yesterdayRial;
      } else if (!session.trades24x7 && pubQuote.tradeDate === pub.date && !pub.isWeekend && pub.minuteOfDay < session.closeMinute) {
        // Posted during today's session: any price within today's range could have been traded.
        const vals = positivePrices([pubQuote.closeRial, pubQuote.lastRial, pubQuote.yesterdayRial, pubQuote.lowRial, pubQuote.highRial]);
        if (vals.length > 0) {
          refLow = minBigint(vals);
          refHigh = maxBigint(vals);
        }
      } else {
        // Posted after close (or weekend / prior day quote): reference is end-of-day price.
        const vals = positivePrices([pubQuote.closeRial, pubQuote.lastRial]);
        if (vals.length > 0) {
          refLow = minBigint(vals);
          refHigh = maxBigint(vals);
        }
      }

      if (refLow && refHigh) {
        const entryNum = Number(sig.entryPriceRial);
        if (entryNum < Number(refLow) * (1 - ENTRY_TOLERANCE)) {
          entryMode = "limit_below";
        } else if (entryNum > Number(refHigh) * (1 + ENTRY_TOLERANCE)) {
          entryMode = "limit_above";
        }
      }
    }

    // 2. Collect strictly post-signal trading sessions.
    const postQuotes = sortedQuotes.filter((q) => isQuoteAfterSignal(q.tradeDate, sig.publishedAt, inst, now));
    if (postQuotes.length === 0) {
      return {
        status: entryMode === "immediate" ? "awaiting_market" : "waiting_entry",
        evaluated: false,
        entryMode,
        activatedOn: null,
        refPriceRial: null,
        netReturnPercent: null,
        rawReturn: null,
        dailyBandPercent,
      };
    }

    // 3. For conditional limit/breakout entries, verify a post-signal session actually reached the entry price.
    let activatedOn: string | null = pub.date;
    if (entryMode === "limit_below") {
      const filled = postQuotes.find((q) => {
        const low = quoteLow(q);
        return low > 0n && low <= sig.entryPriceRial!;
      });
      if (!filled) {
        return {
          status: "waiting_entry",
          evaluated: false,
          entryMode,
          activatedOn: null,
          refPriceRial: null,
          netReturnPercent: null,
          rawReturn: null,
          dailyBandPercent,
        };
      }
      activatedOn = filled.tradeDate;
    } else if (entryMode === "limit_above") {
      const filled = postQuotes.find((q) => {
        const high = quoteHigh(q);
        return high > 0n && high >= sig.entryPriceRial!;
      });
      if (!filled) {
        return {
          status: "waiting_entry",
          evaluated: false,
          entryMode,
          activatedOn: null,
          refPriceRial: null,
          netReturnPercent: null,
          rawReturn: null,
          dailyBandPercent,
        };
      }
      activatedOn = filled.tradeDate;
    }

    const latestPost = postQuotes.at(-1)!;
    const refPrice = latestPost.closeRial > 0n ? latestPost.closeRial : latestPost.lastRial;
    if (refPrice <= 0n) {
      return {
        status: "awaiting_market",
        evaluated: false,
        entryMode,
        activatedOn: null,
        refPriceRial: null,
        netReturnPercent: null,
        rawReturn: null,
        dailyBandPercent,
      };
    }

    // 4. Daily price-limit (دامنه نوسان) guard when publication-day quote was unavailable (legacy rows).
    if (!pubQuote && !session.trades24x7) {
      const includeStart = !pub.isWeekend && pub.minuteOfDay < session.closeMinute;
      const sessionsElapsed = countTradingSessions(pub.date, latestPost.tradeDate, includeStart);
      const grossMoveAbs = Math.abs(Number(refPrice - sig.entryPriceRial) / Number(sig.entryPriceRial));
      const actualDayMoveAbs =
        latestPost.yesterdayRial > 0n
          ? Math.abs(Number(refPrice - latestPost.yesterdayRial) / Number(latestPost.yesterdayRial))
          : null;
      if (!isReturnPlausibleForBand(grossMoveAbs, band, sessionsElapsed, actualDayMoveAbs)) {
        return {
          status: "waiting_entry",
          evaluated: false,
          entryMode: refPrice > sig.entryPriceRial ? "limit_below" : "limit_above",
          activatedOn: null,
          refPriceRial: null,
          netReturnPercent: null,
          rawReturn: null,
          dailyBandPercent,
        };
      }
    }

    const rawReturn = computeRawSignalReturn(sig.kind, sig.entryPriceRial, refPrice);
    return {
      status: "open",
      evaluated: true,
      entryMode,
      activatedOn,
      refPriceRial: refPrice,
      netReturnPercent: Math.round(rawReturn * 10_000) / 100,
      rawReturn,
      dailyBandPercent,
    };
  }

  // Fallback when caller only passed a latest price map without daily quote history.
  const latestPrice = input.latestPrice ?? null;
  if (!latestPrice || latestPrice <= 0n) {
    return {
      status: "awaiting_market",
      evaluated: false,
      entryMode: "immediate",
      activatedOn: null,
      refPriceRial: null,
      netReturnPercent: null,
      rawReturn: null,
      dailyBandPercent,
    };
  }

  const cur = tehranClock(now);
  if (!session.trades24x7 && cur.date === pub.date) {
    if (pub.isWeekend || pub.minuteOfDay >= session.closeMinute || cur.minuteOfDay < session.closeMinute) {
      return {
        status: "awaiting_market",
        evaluated: false,
        entryMode: "immediate",
        activatedOn: null,
        refPriceRial: null,
        netReturnPercent: null,
        rawReturn: null,
        dailyBandPercent,
      };
    }
  }

  const rawReturn = computeRawSignalReturn(sig.kind, sig.entryPriceRial, latestPrice);
  return {
    status: "open",
    evaluated: true,
    entryMode: "immediate",
    activatedOn: pub.date,
    refPriceRial: latestPrice,
    netReturnPercent: Math.round(rawReturn * 10_000) / 100,
    rawReturn,
    dailyBandPercent,
  };
}

export function computeSourceScorecards(
  items: SignalScoreItem[],
  latestPrices: Map<string, bigint>,
  market?: ScorecardMarketContext,
): SourceScorecard[] {
  const bySource = new Map<string, { name: string; signals: SignalScoreItem[] }>();
  for (const item of items) {
    if ((item.kind !== "signal_buy" && item.kind !== "signal_sell") || !item.sourceId) continue;
    const bucket = bySource.get(item.sourceId) ?? { name: item.sourceName, signals: [] };
    bucket.signals.push(item);
    bySource.set(item.sourceId, bucket);
  }

  const now = market?.now ?? new Date();
  const cards: SourceScorecard[] = [];
  for (const [sourceId, bucket] of bySource) {
    let buySignals = 0;
    let sellSignals = 0;
    let wins = 0;
    let evaluated = 0;
    let pendingSignals = 0;
    let waitingEntrySignals = 0;
    let returnSum = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let targetsHit = 0;
    let stopsHit = 0;

    // Detect flip-flops: opposite signal by same source on same symbol within 14 days
    const sorted = [...bucket.signals].toSorted((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
    const lastBySymbol = new Map<string, { kind: "signal_buy" | "signal_sell"; at: number }>();
    let flipFlopCount = 0;

    for (const sig of sorted) {
      if (sig.kind === "signal_buy") buySignals++;
      else if (sig.kind === "signal_sell") sellSignals++;
      if (sig.outcomeStatus === "hit_target") targetsHit++;
      if (sig.outcomeStatus === "hit_stop") stopsHit++;

      if (sig.primarySymbol && (sig.kind === "signal_buy" || sig.kind === "signal_sell")) {
        const prev = lastBySymbol.get(sig.primarySymbol);
        if (prev && prev.kind !== sig.kind && sig.publishedAt.getTime() - prev.at <= FLIP_WINDOW_MS) {
          flipFlopCount++;
        }
        lastBySymbol.set(sig.primarySymbol, { kind: sig.kind, at: sig.publishedAt.getTime() });
      }

      const quotes = sig.primarySymbol ? market?.quotesBySymbol?.get(sig.primarySymbol) : undefined;
      const latestPrice = sig.primarySymbol ? latestPrices.get(sig.primarySymbol) ?? null : null;
      const inst = sig.instrument ?? (sig.primarySymbol ? market?.instrumentBySymbol?.get(sig.primarySymbol) ?? null : null);

      const ev = evaluateSignalLifecycle(sig, { quotes, latestPrice, instrument: inst, now });
      if (ev.evaluated && ev.rawReturn !== null) {
        evaluated++;
        returnSum += ev.rawReturn;
        if (ev.rawReturn > 0) {
          wins++;
          grossWin += ev.rawReturn;
        } else {
          grossLoss += Math.abs(ev.rawReturn);
        }
      } else {
        pendingSignals++;
        if (ev.status === "waiting_entry") waitingEntrySignals++;
      }
    }

    cards.push({
      sourceId,
      sourceName: bucket.name,
      totalSignals: bucket.signals.length,
      buySignals,
      sellSignals,
      evaluatedSignals: evaluated,
      pendingSignals,
      waitingEntrySignals,
      hitRate: evaluated > 0 ? Math.round((wins / evaluated) * 1000) / 1000 : null,
      avgReturnPercent: evaluated > 0 ? Math.round((returnSum / evaluated) * 10000) / 100 : null,
      profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : grossWin > 0 ? 99 : null,
      targetsHit,
      stopsHit,
      flipFlopCount,
    });
  }

  return cards.toSorted((a, b) => (b.avgReturnPercent ?? -999) - (a.avgReturnPercent ?? -999) || b.totalSignals - a.totalSignals);
}

export type ConsensusAlert = {
  symbol: string;
  kind: "consensus_buy" | "consensus_sell" | "conflict";
  buySources: string[];
  sellSources: string[];
};

/** Detects multi-channel consensus (2+ sources agree) or conflict (buy vs sell) in the recent window. */
export function detectConsensusAndConflicts(items: SignalScoreItem[], windowDays = 7, now = new Date()): ConsensusAlert[] {
  const cutoff = now.getTime() - windowDays * 24 * 60 * 60 * 1000;
  const bySymbol = new Map<string, { buys: Set<string>; sells: Set<string> }>();

  for (const item of items) {
    if (item.publishedAt.getTime() < cutoff || !item.primarySymbol) continue;
    if (item.kind !== "signal_buy" && item.kind !== "signal_sell") continue;
    const entry = bySymbol.get(item.primarySymbol) ?? { buys: new Set(), sells: new Set() };
    if (item.kind === "signal_buy") entry.buys.add(item.sourceName);
    else entry.sells.add(item.sourceName);
    bySymbol.set(item.primarySymbol, entry);
  }

  const alerts: ConsensusAlert[] = [];
  for (const [symbol, { buys, sells }] of bySymbol) {
    if (buys.size > 0 && sells.size > 0) {
      alerts.push({ symbol, kind: "conflict", buySources: [...buys], sellSources: [...sells] });
    } else if (buys.size >= 2) {
      alerts.push({ symbol, kind: "consensus_buy", buySources: [...buys], sellSources: [] });
    } else if (sells.size >= 2) {
      alerts.push({ symbol, kind: "consensus_sell", buySources: [], sellSources: [...sells] });
    }
  }
  return alerts;
}
