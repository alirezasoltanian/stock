/**
 * Tools the assistant can call. Read tools return numbers from the database and market data;
 * the only write tool creates a proposal for the member to approve (ADR 0002).
 * Rial amounts are returned as integer strings; the assistant shows money in toman.
 */
import { generateText, stepCountIs, tool, type Tool } from "ai";
import { and, desc, eq, gte } from "drizzle-orm";
import { z } from "zod";

import { indexDaily, instrument } from "@/db/schema";
import { modelFor } from "@/lib/ai/models";
import { tehranDate } from "@/lib/dates";
import { computeFees } from "@/lib/fees/calculate";
import { parseMofidPortfolio } from "@/lib/import/mofid-excel";
import { resolveSymbol } from "@/lib/import/resolve";
import { readScreenshot, screenshotToImport, screenshotToTrades } from "@/lib/import/screenshot";
import { plannedRiskReward, suggestedPositionSize, tradeCapitalRisk } from "@/lib/journal/metrics";
import { evaluatePersonalRules } from "@/lib/journal/rules-engine";
import {
  buildPortfolioRuleSnapshot,
  checkRulesForTrade,
  createJournalEntry,
  journalDashboard,
  listPersonalRules,
} from "@/lib/journal/service";
import { fetchCodalLetters } from "@/lib/market/codal";
import { ensureInstrument, refreshQuotes } from "@/lib/market/service";
import { TEDPIX_INS_CODE, type MarketSources } from "@/lib/market/sources";
import { decideMemory, deleteMemory, listMemories, saveMemory, suggestMemory } from "@/lib/memory/service";
import { queryLedgerHistory } from "@/lib/portfolio/ledger-history";
import { portfolioOverview } from "@/lib/portfolio/overview";
import { feeSchedule, listAccounts, listPortfolios, type WorkspaceCtx } from "@/lib/portfolio/service";
import { pendingEntitlementsWithValue } from "@/lib/proposals/entitlements";
import { createCashMoveProposal, createOpeningImportProposal, createTradeImportProposal, listProposals } from "@/lib/proposals/service";
import { getSkillByName } from "@/lib/skills/service";
import { fileStorage } from "@/lib/storage";

const str = (value: bigint | null | undefined) => (value === null || value === undefined ? null : value.toString());
const pct = (value: number | null | undefined) => (value === null || value === undefined ? null : Math.round(value * 10000) / 100);

async function resolveOrThrow(sources: MarketSources, symbol: string) {
  const match = await resolveSymbol(sources, symbol);
  if (match.status === "unresolved") throw new Error(`نماد «${symbol}» در TSETMC پیدا نشد.`);
  return match;
}

export function buildTools(ctx: WorkspaceCtx, sources: MarketSources, extraTools: Record<string, Tool> = {}) {
  const baseTools = {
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
        strategyTags: z
          .array(z.string().trim().min(1).max(40))
          .max(10)
          .optional()
          .describe("Optional strategy tags to apply to extracted trades, e.g. ['رهن-مغازه']"),
        note: z.string().trim().max(1000).optional().describe("Optional note to attach to extracted trades"),
      }),
      execute: async ({ accountId, fileKey, strategyTags, note }) => {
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
              trades: parsed.trades.map((trade) => ({
                ...trade,
                strategyTags: strategyTags ?? [],
                note: note ?? "",
              })),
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
        const rules = await listPersonalRules(ctx);
        const ruleAlerts: { symbol: string; title: string; severity: string; status: string; message: string }[] = [];
        if (rules.some((rule) => rule.active)) {
          const snapshot = await buildPortfolioRuleSnapshot(ctx, sources);
          for (const trade of trades) {
            const match = await resolveSymbol(sources, trade.symbol).catch(() => ({ status: "unresolved" as const }));
            const insCode = match.status === "unresolved" ? null : match.insCode;
            const [inst] = insCode
              ? await ctx.db.select({ sectorName: instrument.sectorName }).from(instrument).where(eq(instrument.insCode, insCode))
              : [];
            const evaluations = evaluatePersonalRules(
              rules,
              {
                side: trade.side,
                insCode,
                symbol: trade.symbol,
                sectorName: inst?.sectorName ?? null,
                quantity: BigInt(trade.quantity),
                priceRial: BigInt(trade.priceRial),
              },
              snapshot,
            );
            for (const item of evaluations) {
              if (item.status !== "pass") {
                ruleAlerts.push({ symbol: trade.symbol, title: item.title, severity: item.severity, status: item.status, message: item.message });
              }
            }
          }
        }
        return {
          proposalId: created.id,
          title: created.title,
          link: `/proposals/${created.id}`,
          ruleAlerts,
          note: "تا عضو تأیید نکند چیزی ثبت نمی‌شود.",
        };
      },
    }),

    propose_cash_moves: tool({
      description:
        "Creates a PROPOSAL to record one or more cash movements (deposit, withdrawal, or dividend) in an account, with optional strategy tags (e.g. «رهن-مغازه» to track a funded budget across deposit and trades) and note. Nothing is written to the ledger until the member approves it on the proposal page.",
      inputSchema: z.object({
        accountId: z.string().describe("Account id from list_accounts"),
        moves: z
          .array(
            z.object({
              kind: z.enum(["deposit", "withdrawal", "dividend"]),
              amountRial: z.number().int().positive().describe("Cash amount in rial (not toman; multiply toman by 10)"),
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("ISO date YYYY-MM-DD; omit for today in Tehran"),
              strategyTags: z.array(z.string().trim().min(1).max(40)).max(10).optional().describe("Tags to link this cash move with related trades, e.g. ['رهن-مغازه']"),
              note: z.string().trim().max(1000).optional().describe("Explanation or source of funds, e.g. پول رهن مغازه"),
            }),
          )
          .min(1),
      }),
      execute: async ({ accountId, moves }) => {
        if (!(await listAccounts(ctx)).some((account) => account.id === accountId)) return { error: "این حساب پیدا نشد." };
        const today = tehranDate();
        const created = await createCashMoveProposal(ctx, {
          accountId,
          source: "agent",
          moves: moves.map((move) => ({
            kind: move.kind,
            date: move.date ?? today,
            amountRial: BigInt(move.amountRial),
            strategyTags: move.strategyTags ?? [],
            note: move.note ?? "",
          })),
        });
        return {
          proposalId: created.id,
          title: created.title,
          link: `/proposals/${created.id}`,
          note: "تا عضو تأیید نکند چیزی ثبت نمی‌شود.",
        };
      },
    }),

    list_ledger_entries: tool({
      description:
        "Lists ledger entries (deposits, withdrawals, dividends, buys, sells, opening balances) with their notes and strategy tags, plus deterministic cash/position totals for the filtered slice. Use this to inspect past deposits, search notes (e.g. «رهن مغازه»), or report the status and remaining cash/P&L of a tagged budget.",
      inputSchema: z.object({
        accountId: z.string().optional().describe("Filter by one account id from list_accounts; omit for all accounts"),
        tag: z.string().optional().describe("Exact strategy tag to filter and summarize, e.g. «رهن-مغازه»"),
        kind: z
          .enum(["opening_position", "opening_cash", "buy", "sell", "deposit", "withdrawal", "dividend", "bonus_issue"])
          .optional(),
        search: z.string().optional().describe("Search substring in notes, symbols or tags"),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      execute: async ({ accountId, tag, kind, search, limit }) => {
        if (accountId && !(await listAccounts(ctx)).some((account) => account.id === accountId)) {
          return { error: "این حساب پیدا نشد." };
        }
        const history = await queryLedgerHistory(ctx, sources, { accountId, tag, kind, search, limit });
        return {
          totalMatched: history.totalMatched,
          summary: {
            depositsRial: str(history.summary.depositsRial),
            withdrawalsRial: str(history.summary.withdrawalsRial),
            dividendsRial: str(history.summary.dividendsRial),
            buysTotalRial: str(history.summary.buysTotalRial),
            sellsNetRial: str(history.summary.sellsNetRial),
            netCashRemainingRial: str(history.summary.netCashRemainingRial),
            holdingsMarketValueRial: str(history.summary.holdingsMarketValueRial),
            totalEstimatedValueRial: str(history.summary.totalEstimatedValueRial),
            unpricedSymbols: history.summary.unpricedSymbols,
          },
          positions: history.positions.map((pos) => ({
            symbol: pos.symbol,
            boughtQuantity: str(pos.boughtQuantity),
            soldQuantity: str(pos.soldQuantity),
            netQuantity: str(pos.netQuantity),
            totalBuyCostRial: str(pos.totalBuyCostRial),
            totalSellProceedsRial: str(pos.totalSellProceedsRial),
            latestCloseRial: str(pos.latestCloseRial),
            latestCloseDate: pos.latestCloseDate,
            estimatedMarketValueRial: str(pos.estimatedMarketValueRial),
            estimatedPnlRial: str(pos.estimatedPnlRial),
          })),
          entries: history.entries.map((entry) => ({
            id: entry.id,
            account: entry.accountLabel,
            date: entry.date,
            dateJalali: entry.dateJalali,
            kind: entry.kind,
            symbol: entry.symbol,
            quantity: str(entry.quantity),
            priceRial: str(entry.priceRial),
            amountRial: str(entry.amountRial),
            feeRial: str(entry.feeRial),
            taxRial: str(entry.taxRial),
            strategyTags: entry.strategyTags,
            note: entry.note,
            source: entry.source,
          })),
        };
      },
    }),

    check_trade_rules: tool({
      description:
        "Checks a planned buy/sell trade against the member's active personal risk & behavioral rules (position weight, TSETMC sector concentration, cash reserve, R/R, capital risk, daily trade cap, checklists) and calculates exact R/R and suggested position sizes. Always call this before recommending or proposing a trade.",
      inputSchema: z.object({
        symbol: z.string().describe("Persian ticker, e.g. فولاد"),
        side: z.enum(["buy", "sell"]),
        quantity: z.number().int().positive(),
        priceRial: z.number().int().positive().describe("Planned execution price per share in rial"),
        stopLossRial: z.number().int().positive().optional().describe("Stop-loss price in rial"),
        targetPriceRial: z.number().int().positive().optional().describe("Target price in rial"),
      }),
      execute: async ({ symbol, side, quantity, priceRial, stopLossRial, targetPriceRial }) => {
        const match = await resolveSymbol(sources, symbol).catch(() => ({ status: "unresolved" as const }));
        const insCode = match.status === "unresolved" ? null : match.insCode;
        const entry = BigInt(priceRial);
        const stop = stopLossRial ? BigInt(stopLossRial) : null;
        const target = targetPriceRial ? BigInt(targetPriceRial) : null;
        const qty = BigInt(quantity);
        const { evaluations, snapshot } = await checkRulesForTrade(ctx, sources, {
          side,
          insCode,
          symbol,
          quantity: qty,
          priceRial: entry,
          stopLossRial: stop,
          targetPriceRial: target,
        });
        const rr = plannedRiskReward({ side, entryPriceRial: entry, stopLossRial: stop, targetPriceRial: target });
        const risk = tradeCapitalRisk({ entryPriceRial: entry, stopLossRial: stop, quantity: qty, netWorthRial: snapshot.netWorthRial });
        const sharesAt1Pct = stop ? suggestedPositionSize({ netWorthRial: snapshot.netWorthRial, riskPercent: 1, entryPriceRial: entry, stopLossRial: stop }) : null;
        const sharesAt2Pct = stop ? suggestedPositionSize({ netWorthRial: snapshot.netWorthRial, riskPercent: 2, entryPriceRial: entry, stopLossRial: stop }) : null;
        return {
          symbol,
          plannedRiskReward: rr !== null ? Math.round(rr * 100) / 100 : null,
          capitalRiskRial: str(risk?.riskRial),
          capitalRiskPercent: risk?.riskPercent != null ? Math.round(risk.riskPercent * 100) / 100 : null,
          suggestedSharesAt1Pct: str(sharesAt1Pct),
          suggestedSharesAt2Pct: str(sharesAt2Pct),
          evaluations,
        };
      },
    }),

    list_journal_entries: tool({
      description:
        "Returns the member's recent decision journal entries, process-vs-outcome analytics (average R-multiple, rule adherence, dangerous wins, due reviews, cognitive biases), and active personal rules.",
      inputSchema: z.object({}),
      execute: async () => {
        const [dashboard, rules] = await Promise.all([journalDashboard(ctx), listPersonalRules(ctx)]);
        return {
          summary: dashboard.summary,
          activeRules: rules.filter((r) => r.active).map((r) => ({ title: r.title, kind: r.kind, severity: r.severity, params: r.params })),
          recentEntries: dashboard.entries.slice(0, 15).map((entry) => ({
            id: entry.id,
            symbol: entry.symbol,
            action: entry.action,
            decidedOn: entry.decidedOn,
            horizon: entry.horizon,
            thesis: entry.thesis,
            invalidation: entry.invalidation,
            entryPriceRial: str(entry.entryPriceRial),
            stopLossRial: str(entry.stopLossRial),
            targetPriceRial: str(entry.targetPriceRial),
            emotionalState: entry.emotionalState,
            biases: entry.biases,
            reviewOn: entry.reviewOn,
            reviewed: Boolean(entry.reviewedAt),
            processQuality: entry.processQuality,
            outcomeQuality: entry.outcomeQuality,
            lesson: entry.lesson,
          })),
        };
      },
    }),

    create_journal_entry: tool({
      description:
        "Records a pre-trade decision in the member's decision journal (thesis, invalidation trigger, pre-mortem, entry/stop/target prices, horizon, confidence, emotional state and biases). Does not modify the financial ledger.",
      inputSchema: z.object({
        symbol: z.string().describe("Persian ticker, e.g. فولاد"),
        action: z.enum(["buy", "sell", "hold", "pass"]),
        thesis: z.string().min(3).describe("Falsifiable reason for the decision"),
        invalidation: z.string().optional().describe("Condition that invalidates the thesis"),
        preMortem: z.string().optional().describe("Most likely cause if this trade fails"),
        entryPriceRial: z.number().int().positive().optional(),
        stopLossRial: z.number().int().positive().optional(),
        targetPriceRial: z.number().int().positive().optional(),
        quantity: z.number().int().positive().optional(),
        horizon: z.enum(["scalp", "swing", "position", "long_term"]).default("swing"),
        confidence: z.number().int().min(1).max(5).default(3),
        emotionalState: z.enum(["calm", "fomo", "anxious", "revenge", "overconfident", "bored"]).default("calm"),
        biases: z.array(z.string()).optional(),
        reviewOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
      execute: async (input) => {
        const match = await resolveSymbol(sources, input.symbol).catch(() => ({ status: "unresolved" as const }));
        const insCode = match.status === "unresolved" ? null : match.insCode;
        const entry = input.entryPriceRial ? BigInt(input.entryPriceRial) : null;
        const stop = input.stopLossRial ? BigInt(input.stopLossRial) : null;
        const target = input.targetPriceRial ? BigInt(input.targetPriceRial) : null;
        const qty = input.quantity ? BigInt(input.quantity) : null;
        const ruleChecksSnapshot =
          (input.action === "buy" || input.action === "sell") && entry && qty
            ? (await checkRulesForTrade(ctx, sources, {
                side: input.action,
                insCode,
                symbol: input.symbol,
                quantity: qty,
                priceRial: entry,
                stopLossRial: stop,
                targetPriceRial: target,
              })).evaluations
            : [];
        const saved = await createJournalEntry(ctx, {
          insCode,
          symbol: input.symbol,
          action: input.action,
          decidedOn: tehranDate(),
          horizon: input.horizon,
          thesis: input.thesis,
          invalidation: input.invalidation,
          preMortem: input.preMortem,
          entryPriceRial: entry,
          stopLossRial: stop,
          targetPriceRial: target,
          quantity: qty,
          confidence: input.confidence,
          emotionalState: input.emotionalState,
          biases: input.biases ?? [],
          ruleChecksSnapshot,
          reviewOn: input.reviewOn ?? null,
        });
        const rr =
          input.action === "buy" || input.action === "sell"
            ? plannedRiskReward({ side: input.action, entryPriceRial: entry, stopLossRial: stop, targetPriceRial: target })
            : null;
        return {
          id: saved.id,
          link: "/journal",
          plannedRiskReward: rr !== null ? Math.round(rr * 100) / 100 : null,
          ruleViolations: ruleChecksSnapshot.filter((item) => item.status === "fail"),
        };
      },
    }),

    save_memory: tool({
      description:
        "Saves a long-term memory as ACTIVE immediately. Call this ONLY when the member explicitly asked to remember something (e.g. «یادت بمونه...», «این رو ذخیره کن»). Never call this on your own initiative — use suggest_memory instead.",
      inputSchema: z.object({
        content: z.string().trim().min(3).max(400).describe("Concise Persian note to remember across future conversations"),
        category: z.enum(["strategy", "risk", "preference", "fact", "watchlist"]).default("preference"),
      }),
      execute: async ({ content, category }) => {
        const saved = await saveMemory(ctx, { content, category, source: "explicit" });
        return { memoryId: saved.id, status: saved.status, content: saved.content, category: saved.category };
      },
    }),

    suggest_memory: tool({
      description:
        "Proposes a long-term memory when you detect an important lasting preference, strategy or risk habit that the member did NOT explicitly ask to save. Stores it as PENDING and asks the member to confirm before it becomes active.",
      inputSchema: z.object({
        content: z.string().trim().min(3).max(400).describe("Concise Persian note proposed for long-term memory"),
        category: z.enum(["strategy", "risk", "preference", "fact", "watchlist"]).default("preference"),
        reason: z.string().trim().max(200).optional().describe("Short Persian reason why this is worth remembering"),
      }),
      execute: async ({ content, category, reason }) => {
        const { memory, alreadyActive } = await suggestMemory(ctx, { content, category, reason });
        return {
          memoryId: memory.id,
          status: memory.status,
          alreadyActive,
          content: memory.content,
          category: memory.category,
          reason: memory.reason,
          note: alreadyActive ? "این نکته از قبل در حافظهٔ فعال هست." : "تا عضو تأیید نکند وارد حافظهٔ فعال نمی‌شود.",
        };
      },
    }),

    confirm_memory: tool({
      description: "Approves or dismisses a pending suggested memory after the member replies yes/no in chat.",
      inputSchema: z.object({
        memoryId: z.uuid(),
        decision: z.enum(["approve", "dismiss"]),
      }),
      execute: async ({ memoryId, decision }) => {
        const updated = await decideMemory(ctx, memoryId, decision);
        return { memoryId: updated.id, status: updated.status, content: updated.content };
      },
    }),

    list_memories: tool({
      description: "Lists the member's active long-term memories and any pending memory suggestions awaiting approval.",
      deferLoading: true,
      inputSchema: z.object({}),
      execute: async () => {
        const [active, pending] = await Promise.all([listMemories(ctx, "active"), listMemories(ctx, "pending")]);
        return {
          active: active.map((m) => ({ memoryId: m.id, category: m.category, content: m.content })),
          pending: pending.map((m) => ({ memoryId: m.id, category: m.category, content: m.content, reason: m.reason })),
        };
      },
    }),

    forget_memory: tool({
      description: "Deletes a long-term memory when the member asks to forget or remove it.",
      deferLoading: true,
      inputSchema: z.object({ memoryId: z.uuid() }),
      execute: async ({ memoryId }) => {
        await deleteMemory(ctx, memoryId);
        return { deleted: true, memoryId };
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

    codal_search: tool({
      description:
        "Searches recent corporate disclosures and reports published on Codal (codal.ir) for a Persian stock symbol (monthly sales, financial statements, AGMs, capital increases).",
      deferLoading: true,
      inputSchema: z.object({
        symbol: z.string().describe("Persian ticker, e.g. فولاد"),
        limit: z.number().int().min(1).max(20).default(8),
      }),
      execute: async ({ symbol, limit }) => {
        const letters = (await fetchCodalLetters(symbol)).slice(0, limit);
        return { symbol, count: letters.length, letters };
      },
    }),
  };

  return {
    ...baseTools,
    load_skill: tool({
      description:
        "Loads a workspace skill by name. Inline skills return their instructions into this conversation; fork skills run in an isolated context with only their allowed tools and return a concise summary.",
      inputSchema: z.object({
        name: z.string().describe("Skill slug from the active skills index"),
        arguments: z.string().optional().describe("Optional context or target (e.g. symbol or portfolio name)"),
      }),
      execute: async ({ name, arguments: skillArgs }) => {
        const skill = await getSkillByName(ctx, name);
        if (!skill || !skill.enabled) return { error: `اسکیل فعالی به نام «${name}» پیدا نشد.` };
        if (skill.contextMode === "inline") {
          return {
            name: skill.name,
            version: skill.version,
            contextMode: "inline",
            allowedTools: skill.allowedTools,
            instructions: skill.body,
          };
        }
        const allAvailable: Record<string, Tool> = { ...baseTools, ...extraTools };
        const allowedSet = new Set(skill.allowedTools);
        const scopedTools: Record<string, Tool> = {};
        for (const [toolName, t] of Object.entries(allAvailable)) {
          if (allowedSet.size === 0 || allowedSet.has(toolName)) scopedTools[toolName] = t;
        }
        const { text } = await generateText({
          model: modelFor(skill.modelRole ?? "agent"),
          system: `تو در حال اجرای مستقل اسکیل «${skill.name}» برای دستیار بورس هستی. فقط از ابزارهای مجاز استفاده کن و هیچ عددی از حافظه نگو.\n\n${skill.body}`,
          prompt: skillArgs?.trim() || `اسکیل «${skill.name}» را اجرا کن و خروجی ساختاریافتهٔ فارسی بده.`,
          tools: scopedTools,
          stopWhen: stepCountIs(6),
        });
        return { name: skill.name, version: skill.version, contextMode: "fork", result: text.trim() };
      },
    }),
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
