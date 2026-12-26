// Read-only check for the deployment network. No ledger writes or subscriptions.
import { barSources, tsetmc } from "@/lib/market/sources";
import { factors, parseBars, reconcile } from "@/lib/market/technical-bars";
import { verifiedTail } from "@/lib/market/bar-service";

async function check(symbol: string) {
  const matches = (await tsetmc.search(symbol)).filter((m) => m.active && m.symbol === symbol);
  if (matches.length !== 1) throw new Error("Expected one active match for " + symbol);
  const code = matches[0].insCode;
  const [history, dividends, changes] = await Promise.all([
    barSources.history(code), barSources.dividends(code), barSources.capital(code),
  ]);
  const bars = reconcile(parseBars(history, new Date()), factors(dividends, changes)).filter((b) => b.final);
  const tail = verifiedTail(bars);
  console.log({
    symbol, code, sessions: bars.length, verified: tail.length,
    unresolved: bars.filter((b) => b.quality === "gap").map((b) => b.date),
    lastEvent: bars.findLast((b) => b.factor)?.factor,
    latest: tail.at(-1),
  });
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
