// Calls the live market sources once and prints a summary.
import { nobitex, tsetmc } from "@/lib/market/sources";

async function main() {
  const results = await tsetmc.search("فولاد");
  console.log("search", results.slice(0, 3));
  const info = await tsetmc.info(results[0].insCode);
  console.log("info", info.symbol, info.market, info.kind, info.sectorName);
  console.log("quote", await tsetmc.quote(info.insCode));
  const index = await tsetmc.indexHistory();
  console.log("index", index.length, index.at(-1));
  console.log("usdt rial", await nobitex.usdtRial());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
