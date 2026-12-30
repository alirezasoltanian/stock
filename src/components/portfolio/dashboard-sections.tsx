import Link from "next/link";
import { cache } from "react";
import { AlertTriangleIcon, BriefcaseBusinessIcon, GiftIcon } from "lucide-react";

import { NewAccountDialog } from "@/components/portfolio/account-dialogs";
import { HoldingsTable, PnlText } from "@/components/portfolio/holdings-table";
import { PerformanceChart } from "@/components/portfolio/performance-chart";
import { ScopeSelect } from "@/components/portfolio/scope-select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { formatJalali, formatNumberFa, formatPercent, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { comparisonSeries } from "@/lib/portfolio/comparison";
import { portfolioOverview, portfolioPerformanceSeries, portfolioValuation } from "@/lib/portfolio/overview";
import { listAccounts, listBrokers, listHolders, listPortfolios } from "@/lib/portfolio/service";
import { pendingEntitlementsWithValue } from "@/lib/proposals/entitlements";

const portfolioComparisonColumns: DataTableColumn[] = [
  { id: "portfolio", label: "پورتفولیو" },
  { id: "netWorth", label: "ارزش خالص", align: "end", cellClassName: "tabular-nums" },
  { id: "unrealizedPnl", label: "سود و زیان باز", align: "end" },
  { id: "portfolioReturn", label: "بازده", align: "end", cellClassName: "tabular-nums" },
  { id: "indexReturn", label: "شاخص در همان مدت", align: "end", cellClassName: "tabular-nums" },
];

const getDashboardMeta = cache(async () => {
  const { ctx, workspace } = await workspaceCtx();
  const [accounts, portfolios] = await Promise.all([listAccounts(ctx), listPortfolios(ctx)]);
  return { ctx, workspace, accounts, portfolios };
});

const resolveDashboardScope = cache(async (portfolioId: string | undefined) => {
  const meta = await getDashboardMeta();
  const selected = portfolioId ? meta.portfolios.find((portfolio) => portfolio.id === portfolioId) : undefined;
  const accountIds = selected ? selected.accountIds : meta.accounts.map((account) => account.id);
  return { ...meta, selected, accountIds };
});

const getDashboardValuation = cache(async (portfolioId: string | undefined) => {
  const scope = await resolveDashboardScope(portfolioId);
  if (scope.accounts.length === 0) return null;
  return portfolioValuation(scope.ctx, liveSources, scope.accountIds);
});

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

export async function DashboardSince({ portfolioId }: { portfolioId: string | undefined }) {
  const valuation = await getDashboardValuation(portfolioId);
  if (!valuation?.since) return <div className="h-5" aria-hidden="true" />;
  return <p className="min-h-5 text-sm text-muted-foreground">از {formatJalali(valuation.since)}</p>;
}

export async function DashboardScopeSelect({ portfolioId }: { portfolioId: string | undefined }) {
  const { accounts, portfolios, selected } = await resolveDashboardScope(portfolioId);
  if (accounts.length === 0) return null;

  return (
    <ScopeSelect
      value={selected?.id ?? "all"}
      options={[{ value: "all", label: "همه‌ی حساب‌ها" }, ...portfolios.map((portfolio) => ({ value: portfolio.id, label: portfolio.name }))]}
    />
  );
}

export async function DashboardOverviewSection({ portfolioId }: { portfolioId: string | undefined }) {
  const { ctx, workspace, accounts, accountIds } = await resolveDashboardScope(portfolioId);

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

  const [valuation, entitlements] = await Promise.all([
    getDashboardValuation(portfolioId),
    pendingEntitlementsWithValue(ctx, accountIds),
  ]);
  if (!valuation) return null;

  const { totals, problems } = valuation;
  const entitlementValue = entitlements.reduce((sum, item) => sum + (item.estimateRial ?? 0n), 0n);
  const unrealizedRatio = totals.costRial > 0n ? Number(totals.unrealizedPnlRial) / Number(totals.costRial) : null;

  return (
    <div className="flex flex-col gap-6">
      {(problems.length > 0 || totals.missingPrices.length > 0) && (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>بخشی از عددها کامل نیست</AlertTitle>
          <AlertDescription>
            {totals.missingPrices.length > 0 && <p>برای {totals.missingPrices.length} نماد قیمتی در دست نیست و در جمع‌ها حساب نشده است.</p>}
            {problems.length > 0 && <p>{problems.length} رویداد دفتر کل اعمال نشد؛ صفحه‌ی حساب را ببینید.</p>}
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
    </div>
  );
}

export async function DashboardPerformanceSection({ portfolioId }: { portfolioId: string | undefined }) {
  const { ctx, accounts, accountIds } = await resolveDashboardScope(portfolioId);
  if (accounts.length === 0) return null;

  const { since, series } = await portfolioPerformanceSeries(ctx, liveSources, accountIds);
  const chartData = comparisonSeries(series);
  const last = chartData.at(-1);

  return (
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
            {since && !series.length
              ? "تاریخچهٔ قیمت دارایی‌ها کامل نیست. بازده تا دریافت قیمت‌های لازم نمایش داده نمی‌شود."
              : "برای نمایش نمودار هنوز دادهٔ کافی از تاریخ شروع مشترک نداریم."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export async function DashboardHoldingsSection({ portfolioId }: { portfolioId: string | undefined }) {
  const valuation = await getDashboardValuation(portfolioId);
  if (!valuation || valuation.rows.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>دارایی‌ها</CardTitle>
        <CardDescription>نمادی که در چند حساب هست، یک ردیف با میانگین موزون است.</CardDescription>
      </CardHeader>
      <CardContent>
        <HoldingsTable rows={valuation.rows} />
      </CardContent>
    </Card>
  );
}

export async function DashboardComparisonSection() {
  const { ctx, accounts, portfolios } = await getDashboardMeta();
  if (accounts.length === 0 || portfolios.length <= 1) return null;

  const comparison = await Promise.all(
    portfolios.map(async (portfolio) => {
      const portfolioView = await portfolioOverview(ctx, liveSources, portfolio.accountIds);
      return { portfolio, overview: portfolioView, returns: comparisonSeries(portfolioView.series).at(-1) };
    }),
  );

  return (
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
  );
}

export function DashboardSinceSkeleton() {
  return (
    <div className="flex h-5 items-center">
      <Skeleton className="h-3.5 w-28" />
    </div>
  );
}

export function DashboardScopeSelectSkeleton() {
  return <Skeleton className="h-8 w-64 rounded-lg" />;
}

export function DashboardOverviewSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 4 }).map((_, index) => (
        <Card key={index}>
          <CardHeader>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-7 w-40" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-3.5 w-36" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function DashboardPerformanceSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardHeader>
        <CardTitle>بازده در برابر شاخص و تتر</CardTitle>
        <CardDescription>بازده زمانی با حذف اثر واریز و برداشت. خط‌های قطع‌شده نشان‌دهندهٔ نبود داده‌اند.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <div className="flex flex-wrap gap-8">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="space-y-1.5">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-6 w-20" />
            </div>
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-lg" />
      </CardContent>
    </Card>
  );
}

export function DashboardHoldingsSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardHeader>
        <CardTitle>دارایی‌ها</CardTitle>
        <CardDescription>نمادی که در چند حساب هست، یک ردیف با میانگین موزون است.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-10 w-full rounded-md" />
        <Skeleton className="h-10 w-full rounded-md" />
        <Skeleton className="h-10 w-full rounded-md" />
      </CardContent>
    </Card>
  );
}

export function DashboardComparisonSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardHeader>
        <CardTitle>مقایسه‌ی پورتفولیوها</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-10 w-full rounded-md" />
        <Skeleton className="h-10 w-full rounded-md" />
      </CardContent>
    </Card>
  );
}
