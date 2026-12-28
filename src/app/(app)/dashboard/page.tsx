import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangleIcon, BriefcaseBusinessIcon, GiftIcon } from "lucide-react";

import { NewAccountDialog } from "@/components/portfolio/account-dialogs";
import { HoldingsTable, PnlText } from "@/components/portfolio/holdings-table";
import { PerformanceChart } from "@/components/portfolio/performance-chart";
import { comparisonSeries } from "@/lib/portfolio/comparison";
import { ScopeSelect } from "@/components/portfolio/scope-select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { formatJalali, formatNumberFa, formatPercent, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { portfolioOverview } from "@/lib/portfolio/overview";
import { listAccounts, listBrokers, listHolders, listPortfolios } from "@/lib/portfolio/service";
import { pendingEntitlementsWithValue } from "@/lib/proposals/entitlements";

export const metadata: Metadata = { title: "داشبورد" };

const portfolioComparisonColumns: DataTableColumn[] = [
  { id: "portfolio", label: "پورتفولیو" },
  { id: "netWorth", label: "ارزش خالص", align: "end", cellClassName: "tabular-nums" },
  { id: "unrealizedPnl", label: "سود و زیان باز", align: "end" },
  { id: "portfolioReturn", label: "بازده", align: "end", cellClassName: "tabular-nums" },
  { id: "indexReturn", label: "شاخص در همان مدت", align: "end", cellClassName: "tabular-nums" },
];

function ReturnStat({ label, value }: { label: string; value: number | null }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={`text-lg font-semibold tabular-nums ${value !== null && value > 0 ? "text-emerald-600 dark:text-emerald-400" : value !== null && value < 0 ? "text-red-600 dark:text-red-400" : ""}`}
      >
        {formatPercent(value)}
      </div>
    </div>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ portfolio?: string }> }) {
  const { ctx, workspace } = await workspaceCtx();
  const [accounts, portfolios, params] = await Promise.all([listAccounts(ctx), listPortfolios(ctx), searchParams]);

  if (accounts.length === 0) {
    const canWrite = roleCan(workspace.role, { portfolio: ["write"] });
    const [holders, brokers] = canWrite ? await Promise.all([listHolders(ctx), listBrokers(ctx)]) : [[], []];
    return (
      <Empty className="border border-dashed" data-dashboard-scope="">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BriefcaseBusinessIcon />
          </EmptyMedia>
          <EmptyTitle>هنوز حسابی ثبت نشده</EmptyTitle>
          <EmptyDescription>حساب کارگزاری و تراز افتتاحیه‌اش را ثبت کنید تا ارزش و بازده اینجا دیده شود.</EmptyDescription>
        </EmptyHeader>
        {canWrite && (
          <EmptyContent>
            <NewAccountDialog holders={holders} brokers={brokers.map((broker) => broker.name)} triggerLabel="ثبت حساب" redirectToAccount />
          </EmptyContent>
        )}
      </Empty>
    );
  }

  const selected = portfolios.find((portfolio) => portfolio.id === params.portfolio);
  const accountIds = selected ? selected.accountIds : accounts.map((account) => account.id);
  const [overview, entitlements, comparison] = await Promise.all([
    portfolioOverview(ctx, liveSources, accountIds),
    pendingEntitlementsWithValue(ctx, accountIds),
    portfolios.length > 1
      ? Promise.all(
          portfolios.map(async (portfolio) => {
            const portfolioView = await portfolioOverview(ctx, liveSources, portfolio.accountIds);
            return { portfolio, overview: portfolioView, returns: comparisonSeries(portfolioView.series).at(-1) };
          }),
        )
      : Promise.resolve([]),
  ]);
  const entitlementValue = entitlements.reduce((sum, item) => sum + (item.estimateRial ?? 0n), 0n);

  const { totals, series } = overview;
  const chartData = comparisonSeries(series);
  const last = chartData.at(-1);
  const unrealizedRatio = totals.costRial > 0n ? Number(totals.unrealizedPnlRial) / Number(totals.costRial) : null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">داشبورد</h1>
          {overview.since && <p className="text-sm text-muted-foreground">از {formatJalali(overview.since)}</p>}
        </div>
        <div className="w-64">
          <ScopeSelect
            value={selected?.id ?? "all"}
            options={[{ value: "all", label: "همه‌ی حساب‌ها" }, ...portfolios.map((portfolio) => ({ value: portfolio.id, label: portfolio.name }))]}
          />
        </div>
      </div>

      {(overview.problems.length > 0 || totals.missingPrices.length > 0) && (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>بخشی از عددها کامل نیست</AlertTitle>
          <AlertDescription>
            {totals.missingPrices.length > 0 && <p>برای {totals.missingPrices.length} نماد قیمتی در دست نیست و در جمع‌ها حساب نشده است.</p>}
            {overview.problems.length > 0 && <p>{overview.problems.length} رویداد دفتر کل اعمال نشد؛ صفحه‌ی حساب را ببینید.</p>}
          </AlertDescription>
        </Alert>
      )}

      {entitlements.length > 0 && (
        <Alert>
          <GiftIcon />
          <AlertTitle>
            {formatNumberFa(entitlements.length)} مورد سهام جایزه یا حق تقدم در انتظار واریز
            {entitlementValue > 0n && ` (حدود ${formatToman(entitlementValue)})`}
          </AlertTitle>
          <AlertDescription>
            <p>
              به حساب‌ها تعلق گرفته ولی هنوز واریز نشده، برای همین در ارزش خالص حساب نمی‌شود:{" "}
              {[...new Set(entitlements.map((item) => item.symbol))].join("، ")}. وقتی واریز شد، در صفحه‌ی همان حساب تأییدش کنید.
            </p>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader>
            <CardDescription>ارزش خالص</CardDescription>
            <CardTitle className="text-xl tabular-nums">{formatToman(totals.netWorthRial)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">پس از کسر کارمزد و مالیات فروش، به‌علاوه‌ی نقد</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>سود و زیان باز</CardDescription>
            <CardTitle className="text-xl">
              <PnlText value={totals.unrealizedPnlRial} />
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">{formatPercent(unrealizedRatio)} نسبت به بهای تمام‌شده</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>سود و زیان محقق‌شده</CardDescription>
            <CardTitle className="text-xl">
              <PnlText value={totals.realizedPnlRial} />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>نقد</CardDescription>
            <CardTitle className="text-xl tabular-nums">{formatToman(totals.cashRial)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>بازده در برابر شاخص و تتر</CardTitle>
          <CardDescription>
            بازده زمانی{last && ` از ${formatJalali(chartData[0].date)} تا ${formatJalali(last.date)}`} با حذف اثر واریز و برداشت.
            خط‌های قطع‌شده نشان‌دهندهٔ نبود داده‌اند.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <div className="flex flex-wrap gap-8">
            <ReturnStat label="پورتفولیو" value={last?.portfolio ?? null} />
            <ReturnStat label="شاخص کل" value={last?.index ?? null} />
            <ReturnStat label="تتر" value={last?.usdt ?? null} />
          </div>
          {chartData.length > 1 ? (
            <PerformanceChart data={chartData} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {overview.since && !series.length
                ? "تاریخچهٔ قیمت دارایی‌ها کامل نیست. بازده تا دریافت قیمت‌های لازم نمایش داده نمی‌شود."
                : "برای نمایش نمودار هنوز دادهٔ کافی از تاریخ شروع مشترک نداریم."}
            </p>
          )}
        </CardContent>
      </Card>

      {overview.rows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>دارایی‌ها</CardTitle>
            <CardDescription>نمادی که در چند حساب هست، یک ردیف با میانگین موزون است.</CardDescription>
          </CardHeader>
          <CardContent>
            <HoldingsTable rows={overview.rows} />
          </CardContent>
        </Card>
      )}

      {comparison.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle>مقایسه‌ی پورتفولیوها</CardTitle>
          </CardHeader>
          <CardContent>
            <DataTable
              storageKey="dashboard-portfolio-comparison"
              caption="مقایسه‌ی پورتفولیوها"
              columns={portfolioComparisonColumns}
              rows={comparison.map(({ portfolio, overview: item, returns }) => ({
                id: portfolio.id,
                cells: {
                  portfolio: (
                    <Link href={`/dashboard?portfolio=${portfolio.id}`} className="font-medium underline-offset-4 hover:underline">
                      {portfolio.name}
                    </Link>
                  ),
                  netWorth: formatToman(item.totals.netWorthRial),
                  unrealizedPnl: <PnlText value={item.totals.unrealizedPnlRial} />,
                  portfolioReturn: formatPercent(returns?.portfolio ?? null),
                  indexReturn: formatPercent(returns?.index ?? null),
                },
                sortValues: {
                  portfolio: portfolio.name,
                  netWorth: bigintSortValue(item.totals.netWorthRial),
                  unrealizedPnl: bigintSortValue(item.totals.unrealizedPnlRial),
                  portfolioReturn: returns?.portfolio ?? null,
                  indexReturn: returns?.index ?? null,
                },
              }))}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
