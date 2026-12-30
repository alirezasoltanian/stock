// Read-only check for the deployment network. No ledger writes or subscriptions.
import { barSources, tsetmc } from "@/lib/market/sources";
import { factors, parseBars, reconcile, type MarketBar } from "@/lib/market/technical-bars";
import { verifiedTail } from "@/lib/market/bar-service";
import { adjustedSessions, evaluateAdjusted } from "@/lib/technical/watch-service";
import { advanceWatch, indicators, watchRule, type Snapshot } from "@/lib/technical/support";

// These are diagnostic examples. Matching OHLC alone cannot establish the chart's adjustment policy.
function checkScenario(symbol: string, bars: MarketBar[]) {
  if (symbol === "انرژی") {
    const candidates = bars.filter((b) => [b.open, b.high, b.low, b.price, b.last].every((price) => price === 48950));
    const rows = adjustedSessions(bars);
    const anchor = candidates.length === 1 ? candidates[0] : null;
    const result =
      anchor &&
      evaluateAdjusted(
        watchRule.parse({
          version: 1,
          basis: "adjusted-close",
          anchorDay: anchor.date,
          anchorPrice: anchor.price,
          supports: [39922, 33541, 25536],
          percent: 3,
          resistance: 62061,
          thesis: "آزمون تصویر انرژی",
        }),
        rows,
        null,
      );
    return {
      candidateDays: candidates.map((b) => b.date),
      verifiedFrom: rows[0]?.date,
      events: result?.events.map((e) => [e.date, e.changes]),
      states: result?.latest.states,
      currentLevels: result?.latest.levels,
    };
  }
  if (symbol === "فولاد") {
    const start = bars.findLastIndex((b, i) => i > 0 && b.yesterday !== bars[i - 1].price);
    const rows = indicators(bars.slice(Math.max(start, 0)));
    const rule = watchRule.parse({
      version: 1,
      basis: "raw-close",
      supports: [],
      percent: 0,
      thesis: "آزمون شکست فولاد",
      trigger: {
        level: 4500,
        direction: "above",
        distance: { unit: "percent", value: 5 },
        confirm: 1,
        volume: true,
        rearm: true,
        reenter: true,
      },
    });
    let state: Snapshot | undefined;
    const events = [];
    for (const row of rows) {
      state = advanceWatch(rule, row, state);
      if (state.changes.length) events.push([row.date, row.price, ...state.changes]);
    }
    return { rawFrom: rows[0]?.date, events, latest: state?.trigger };
  }
}

async function check(symbol: string) {
  const matches = (await tsetmc.search(symbol)).filter((m) => m.active && m.symbol === symbol);
  if (matches.length !== 1) throw new Error("Expected one active match for " + symbol);
  const code = matches[0].insCode;
  const [history, dividends, changes] = await Promise.all([
    barSources.history(code),
    barSources.dividends(code),
    barSources.capital(code),
  ]);
  const bars = reconcile(parseBars(history, new Date()), factors(dividends, changes)).filter((b) => b.final);
  const tail = verifiedTail(bars);
  console.dir(
    {
      symbol,
      code,
      sessions: bars.length,
      verified: tail.length,
      unresolved: bars.filter((b) => b.quality === "gap").map((b) => b.date),
      lastEvent: bars.findLast((b) => b.factor)?.factor,
      latest: tail.at(-1),
      scenario: checkScenario(symbol, bars),
    },
    { depth: null },
  );
}

async function main() {
  const symbols = process.argv.slice(2);
  for (const symbol of symbols.length ? symbols : ["انرژی", "فولاد", "عیار"]) {
    try {
      await check(symbol);
    } catch (error) {
      console.error(symbol, error);
      process.exitCode = 1;
    }
  }
}

void main();
