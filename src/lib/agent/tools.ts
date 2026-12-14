/**
 * Tools the assistant can call. Read tools return numbers from the database and market data;
 * the only write tool creates a proposal for the member to approve (ADR 0002).
 * Rial amounts are returned as integer strings; the assistant shows money in toman.
 */
import { tool } from "ai";
import { and, desc, eq, gte } from "drizzle-orm";
import { z } from "zod";

import { indexDaily } from "@/db/schema";
import { tehranDate } from "@/lib/dates";
import { computeFees } from "@/lib/fees/calculate";
import { parseMofidPortfolio } from "@/lib/import/mofid-excel";
import { resolveSymbol } from "@/lib/import/resolve";
import { readScreenshot, screenshotToImport, screenshotToTrades } from "@/lib/import/screenshot";
import { ensureInstrument, refreshQuotes } from "@/lib/market/service";
import { TEDPIX_INS_CODE, type MarketSources } from "@/lib/market/sources";
import { portfolioOverview } from "@/lib/portfolio/overview";
import { feeSchedule, listAccounts, listPortfolios, type WorkspaceCtx } from "@/lib/portfolio/service";
import { pendingEntitlementsWithValue } from "@/lib/proposals/entitlements";
import { createOpeningImportProposal, createTradeImportProposal, listProposals } from "@/lib/proposals/service";
import { fileStorage } from "@/lib/storage";

const str = (value: bigint | null | undefined) => (value === null || value === undefined ? null : value.toString());
const pct = (value: number | null | undefined) => (value === null || value === undefined ? null : Math.round(value * 10000) / 100);

async function resolveOrThrow(sources: MarketSources, symbol: string) {
  const match = await resolveSymbol(sources, symbol);
  if (match.status === "unresolved") throw new Error(`نماد «${symbol}» در TSETMC پیدا نشد.`);
  return match;
}

export function buildTools(ctx: WorkspaceCtx, sources: MarketSources) {
  return {
    portfolio_overview: tool({
      description:
        "Current value, profit and loss, cash, holdings and returns versus the TEDPIX index and USDT, for all accounts or one named portfolio. Use this for any question about the member's own holdings.",
      inputSchema: z.object({
        portfolioName: z.string().optional().describe("Name of a saved portfolio; omit for all accounts"),
      }),
      execute: async ({ portfolioName }) => {
        const [accounts, portfolios] = await Promise.all([listAccounts(ctx), listPortfolios(ctx)]);
        const chosen = portfolioName ? portfolios.find((portfolio) => portfolio.name.includes(portfolioName.trim())) : undefined;
        if (portfolioName && !chosen) return { error: `پورتفولیویی به اسم «${portfolioName}» نیست.`, portfolios: portfolios.map((p) => p.name) };
        const accountIds = chosen ? chosen.accountIds : accounts.map((account) => account.id);
        const overview = await portfolioOverview(ctx, sources, accountIds);
        const entitlements = await pendingEntitlementsWithValue(ctx, accountIds);
        const last = overview.series.at(-1);
        return {
          scope: chosen?.name ?? "همه‌ی حساب‌ها",
          since: overview.since,
          netWorthRial: str(overview.totals.netWorthRial),
          cashRial: str(overview.totals.cashRial),
          costRial: str(overview.totals.costRial),
          unrealizedPnlRial: str(overview.totals.unrealizedPnlRial),
          realizedPnlRial: str(overview.totals.realizedPnlRial),
          returnPercent: pct(last?.portfolioReturn),
          indexReturnPercent: pct(last?.indexReturn),
          usdtReturnPercent: pct(last?.usdtReturn),
          holdings: overview.rows.map((row) => ({
            symbol: row.symbol,
            kind: row.kind,
            quantity: str(row.quantity),
            avgPriceRial: str(row.avgPriceRial),
            breakEvenRial: str(row.breakEvenRial),
            closeRial: str(row.priceRial),
            closeDate: row.tradeDate,
            valueAfterSaleCostsRial: str(row.liquidationValueRial),
            unrealizedPnlRial: str(row.unrealizedPnlRial),
            weightPercent: pct(row.weight),
            priceUnverified: !row.verified || row.stale,
          })),
          pendingEntitlements: entitlements.map((item) => ({
            kind: item.kind,
            symbol: item.symbol,
            quantity: str(item.quantity),
            estimateRial: str(item.estimateRial),
          })),
          unpricedSymbols: overview.totals.missingPrices,
        };
      },
    }),

    list_accounts: tool({
      description: "The member's holders, brokerage accounts (holder at broker) and saved portfolios, with their ids.",
      inputSchema: z.object({}),
      execute: async () => ({
        accounts: (await listAccounts(ctx)).map((account) => ({
          accountId: account.id,
          holder: account.holderName,
          broker: account.brokerName,
          label: account.label,
        })),
        portfolios: (await listPortfolios(ctx)).map((portfolio) => ({ name: portfolio.name, accountIds: portfolio.accountIds })),
      }),
    }),

    list_proposals: tool({
      description: "Recent proposals (changes waiting for the member's approval, or already decided).",
      inputSchema: z.object({}),
      execute: async () => ({
        proposals: (await listProposals(ctx)).slice(0, 20).map((item) => ({
          title: item.title,
          status: item.status,
          link: `/proposals/${item.id}`,
        })),
      }),
    }),

    import_portfolio_file: tool({
      description:
        "Reads an attached Mofid Excel portfolio export or a broker screenshot (either a portfolio holdings page for opening balance, or an executed trades/orders screenshot for daily trades) and creates a PROPOSAL for one account. Nothing is recorded until the member approves it on the proposal page.",
      inputSchema: z.object({
        accountId: z.string().describe("Account id from list_accounts"),
        fileKey: z.string().describe("The storage key shown in the attachment note of the member's message"),
      }),
      execute: async ({ accountId, fileKey }) => {
        if (!fileKey.startsWith(`${ctx.organizationId}/`)) return { error: "این فایل متعلق به این فضای کاری نیست." };
        if (!(await listAccounts(ctx)).some((account) => account.id === accountId)) return { error: "این حساب پیدا نشد." };
        const bytes = await fileStorage().read(fileKey);
        const lower = fileKey.toLowerCase();
        const isExcel = lower.endsWith(".xlsx");
        const today = tehranDate();
        let created;
        if (isExcel) {
          const parsed = await parseMofidPortfolio(bytes);
          created = await createOpeningImportProposal(ctx, sources, {
            accountId,
            source: "mofid_excel",
            date: today,
            cashRial: null,
            rows: parsed.rows,
            expectedTotalValueRial: parsed.totalValueRial,
            warnings: ["مانده‌ی نقد در خروجی اکسل نیست؛ آن را از پنل کارگزاری بنویسید."],
            fileKey,
          });
        } else {
          const mediaType =
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") ? "image/jpeg" : lower.endsWith(".webp") ? "image/webp" : "image/png";
          const extracted = await readScreenshot(bytes, mediaType);
          if (extracted.pageKind === "trades" || extracted.pageKind === "orders") {
            const parsed = screenshotToTrades(extracted, today);
            if (parsed.trades.length === 0) return { error: parsed.warnings[0] ?? "از این تصویر معامله‌ای خوانده نشد." };
            created = await createTradeImportProposal(ctx, sources, {
              accountId,
              source: "screenshot",
              trades: parsed.trades,
              warnings: parsed.warnings,
              fileKey,
            });
          } else {
            const reading = screenshotToImport(extracted);
            if (reading.rows.length === 0) return { error: reading.warnings[0] ?? "از این تصویر ردیفی خوانده نشد." };
            created = await createOpeningImportProposal(ctx, sources, {
              accountId,
              source: "screenshot",
              date: today,
              cashRial: reading.cashRial,
              rows: reading.rows,
              warnings: reading.warnings,
              fileKey,
            });
          }
        }
        return { proposalId: created.id, title: created.title, link: `/proposals/${created.id}`, note: "تا عضو تأیید نکند چیزی ثبت نمی‌شود." };
      },
    }),

    propose_trades: tool({
      description:
        "Creates a PROPOSAL to record one or more buy/sell trades in an account when the member reports trades in chat or voice. Nothing is written to the ledger until the member approves it on the proposal page.",
      inputSchema: z.object({
        accountId: z.string().describe("Account id from list_accounts"),
        trades: z
          .array(
            z.object({
              symbol: z.string().describe("Persian ticker, e.g. فولاد"),
              side: z.enum(["buy", "sell"]),
              quantity: z.number().int().positive(),
              priceRial: z.number().int().positive().describe("Execution price per share in rial (not toman)"),
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("ISO trade date YYYY-MM-DD; omit for today in Tehran"),
              strategyTags: z.array(z.string()).optional(),
              note: z.string().optional(),
            }),
          )
          .min(1),
      }),
      execute: async ({ accountId, trades }) => {
        if (!(await listAccounts(ctx)).some((account) => account.id === accountId)) return { error: "این حساب پیدا نشد." };
        const today = tehranDate();
        const created = await createTradeImportProposal(ctx, sources, {
          accountId,
          source: "agent",
          trades: trades.map((trade) => ({
            symbol: trade.symbol,
            side: trade.side,
            date: trade.date ?? today,
            quantity: BigInt(trade.quantity),
            priceRial: BigInt(trade.priceRial),
            strategyTags: trade.strategyTags ?? [],
            note: trade.note ?? "",
          })),
        });
        return { proposalId: created.id, title: created.title, link: `/proposals/${created.id}`, note: "تا عضو تأیید نکند چیزی ثبت نمی‌شود." };
      },
    }),

    instrument_quote: tool({
      description: "Latest close, last trade and basic facts for one TSETMC symbol (stock, ETF, right or option).",
      deferLoading: true,
      inputSchema: z.object({ symbol: z.string().describe("Persian ticker, e.g. فولاد") }),
      execute: async ({ symbol }) => {
        const match = await resolveOrThrow(sources, symbol);
        const info = await ensureInstrument(ctx.db, sources, match.insCode);
        const [quote] = await refreshQuotes(ctx.db, sources, [match.insCode]);
        return {
          symbol: info.symbol,
          name: info.name,
          kind: info.kind,
          market: info.market,
          sector: info.sectorName,
          closeRial: str(quote?.closeRial),
          lastTradeRial: str(quote?.lastRial),
          yesterdayRial: str(quote?.yesterdayRial),
          changePercent: quote ? pct(Number(quote.closeRial - quote.yesterdayRial) / Number(quote.yesterdayRial)) : null,
          tradeDate: quote?.tradeDate ?? null,
          ambiguousMatch: match.status === "ambiguous" ? match.candidates.map((candidate) => candidate.name) : undefined,
        };
      },
    }),

    instrument_history: tool({
      description: "Daily closing prices of a symbol for the last N trading days, newest last.",
      deferLoading: true,
      inputSchema: z.object({ symbol: z.string(), days: z.number().int().min(2).max(250).default(30) }),
      execute: async ({ symbol, days }) => {
        const match = await resolveOrThrow(sources, symbol);
        const history = (await sources.tsetmc.history(match.insCode)).slice(0, days).toReversed();
        return { symbol, days: history.map((day) => ({ date: day.tradeDate, closeRial: str(day.closeRial) })) };
      },
    }),

    index_history: tool({
      description: "TEDPIX (شاخص کل) closing values for the last N days, newest last.",
      deferLoading: true,
      inputSchema: z.object({ days: z.number().int().min(2).max(400).default(30) }),
      execute: async ({ days }) => {
        const from = new Date(Date.now() - days * 1.6 * 86_400_000).toISOString().slice(0, 10);
        const rows = await ctx.db
          .select({ date: indexDaily.tradeDate, value: indexDaily.value })
          .from(indexDaily)
          .where(and(eq(indexDaily.indexCode, TEDPIX_INS_CODE), gte(indexDaily.tradeDate, from)))
          .orderBy(desc(indexDaily.tradeDate))
          .limit(days);
        return { index: "شاخص کل", days: rows.toReversed() };
      },
    }),

    fee_estimate: tool({
      description: "Trading fee and sale tax for buying or selling a quantity of a symbol at a price, from the dated fee schedule.",
      deferLoading: true,
      inputSchema: z.object({
        symbol: z.string(),
        side: z.enum(["buy", "sell"]),
        quantity: z.number().int().positive(),
        priceRial: z.number().int().positive(),
      }),
      execute: async ({ symbol, side, quantity, priceRial }) => {
        const match = await resolveOrThrow(sources, symbol);
        const info = await ensureInstrument(ctx.db, sources, match.insCode);
        const valueRial = BigInt(quantity) * BigInt(priceRial);
        const fees = computeFees({ market: info.market, kind: info.kind, side, valueRial, on: tehranDate() }, await feeSchedule(ctx.db));
        return {
          symbol: info.symbol,
          valueRial: str(valueRial),
          feeRial: str(fees.feeRial),
          taxRial: str(fees.taxRial),
          totalRial: str(side === "buy" ? valueRial + fees.feeRial : valueRial - fees.feeRial - fees.taxRial),
          known: fees.known,
        };
      },
    }),
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
