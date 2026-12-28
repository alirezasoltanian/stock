import Link from "next/link";
import { ChevronLeftIcon, LayersIcon } from "lucide-react";

import { PnlText } from "@/components/portfolio/holdings-table";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { capitalSourcesOverview } from "@/lib/capital/overview";
import { formatNumberFa, formatPercent, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";

import { EditCapitalSourceDialog, NewCapitalSourceDialog } from "./capital-dialogs";

const kindLabels: Record<string, string> = {
  personal: "شخصی",
  family: "خانواده / امانی",
  goal: "هدف مشخص",
  other: "سایر",
  unallocated: "تخصیص‌نیافته",
};

const activeSourcesColumns: DataTableColumn[] = [
  { id: "name", label: "منبع", cellClassName: "font-medium" },
  { id: "kind", label: "دسته" },
  { id: "flows", label: "واریز / برداشت", align: "end", cellClassName: "tabular-nums text-xs" },
  { id: "cash", label: "نقد فعلی", align: "end", cellClassName: "tabular-nums" },
  { id: "equity", label: "ارزش سهام", align: "end", cellClassName: "tabular-nums" },
  { id: "netWorth", label: "ارزش کل", align: "end", cellClassName: "font-medium tabular-nums" },
  { id: "netProfit", label: "سود خالص", align: "end" },
  { id: "twr", label: "بازده زمانی (TWR)", align: "end", cellClassName: "tabular-nums" },
  { id: "xirr", label: "بازده سالانه (XIRR)", align: "end", cellClassName: "tabular-nums" },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

const archivedSourcesColumns: DataTableColumn[] = [
  { id: "name", label: "منبع", cellClassName: "font-medium" },
  { id: "netWorth", label: "ارزش فعلی", align: "end", cellClassName: "tabular-nums" },
  { id: "netProfit", label: "سود خالص", align: "end" },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

export async function SourcesOverviewSection() {
  const { ctx, workspace } = await workspaceCtx();
  const canWrite = roleCan(workspace.role, { portfolio: ["write"] });
  const { reports } = await capitalSourcesOverview(ctx, liveSources, { includeArchived: true });

  const activeReports = reports.filter((r) => !r.archived);
  const archivedReports = reports.filter((r) => r.archived);
  const namedActive = activeReports.filter((r) => !r.isUnallocated);
  const totalNetWorth = reports.reduce((sum, r) => sum + r.netWorthRial, 0n);
  const totalCash = reports.reduce((sum, r) => sum + r.cashRial, 0n);
  const totalProfit = reports.reduce((sum, r) => sum + r.netProfitRial, 0n);

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>منابع فعال</CardDescription>
            <CardTitle className="tabular-nums">{formatNumberFa(namedActive.length)} منبع</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>ارزش کل تحت ردیابی</CardDescription>
            <CardTitle className="tabular-nums">{formatToman(totalNetWorth)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>مانده نقد کل / سود خالص</CardDescription>
            <CardTitle className="flex flex-wrap items-baseline gap-2 text-base tabular-nums">
              <span>{formatToman(totalCash)}</span>
              <span className="text-sm font-normal">
                (<PnlText value={totalProfit} />)
              </span>
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>منابع سرمایه (مدل سهم‌به‌سهم / جیب‌ها)</CardTitle>
            <CardDescription>
              هر منبع نقد، سهام، واریز و برداشت‌های خودش را دارد و بازده زمانی (TWR) و بازده واقعی با تاریخ واریزها (XIRR) جداگانه حساب می‌شود.
            </CardDescription>
          </div>
          {canWrite && <NewCapitalSourceDialog />}
        </CardHeader>
        <CardContent className="grid gap-4">
          {activeReports.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LayersIcon />
                </EmptyMedia>
                <EmptyTitle>هنوز منبع سرمایه‌ای تعریف نشده</EmptyTitle>
                <EmptyDescription>
                  مثلاً «اجاره مغازه»، «حقوق» یا «خاله زهرا» را بسازید تا از این به بعد در خرید، فروش، واریز و برداشت قابل انتخاب و ردیابی باشد.
                </EmptyDescription>
              </EmptyHeader>
              {canWrite && (
                <EmptyContent>
                  <NewCapitalSourceDialog />
                </EmptyContent>
              )}
            </Empty>
          ) : (
            <DataTable
              storageKey="sources-overview"
              caption="منابع سرمایه"
              columns={activeSourcesColumns}
              rows={activeReports.map((report) => ({
                id: report.sourceId,
                cells: {
                  name: (
                    <>
                      <Link href={`/sources/${encodeURIComponent(report.sourceId)}`} className="underline-offset-4 hover:underline">
                        {report.name}
                      </Link>
                      {report.holdings.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {report.holdings.slice(0, 3).map((h) => (
                            <Badge key={h.insCode} variant="outline" className="text-xs">
                              {h.symbol}
                            </Badge>
                          ))}
                          {report.holdings.length > 3 && (
                            <Badge variant="outline" className="text-xs">
                              +{formatNumberFa(report.holdings.length - 3)}
                            </Badge>
                          )}
                        </div>
                      )}
                    </>
                  ),
                  kind: <Badge variant={report.isUnallocated ? "outline" : "secondary"}>{kindLabels[report.kind] ?? report.kind}</Badge>,
                  flows: (
                    <>
                      <div>واریز: {formatToman(report.depositsRial)}</div>
                      {report.withdrawalsRial > 0n && <div className="text-muted-foreground">برداشت: {formatToman(report.withdrawalsRial)}</div>}
                    </>
                  ),
                  cash: formatToman(report.cashRial),
                  equity: formatToman(report.liquidationValueRial),
                  netWorth: formatToman(report.netWorthRial),
                  netProfit: (
                    <>
                      <PnlText value={report.netProfitRial} />
                      {report.simpleReturnPct !== null && (
                        <div className="text-xs text-muted-foreground tabular-nums">{formatPercent(report.simpleReturnPct)}</div>
                      )}
                    </>
                  ),
                  twr: formatPercent(report.twr),
                  xirr: formatPercent(report.xirr),
                  actions: (
                    <div className="flex items-center justify-end gap-1">
                      {canWrite && !report.isUnallocated && report.kind !== "unallocated" && (
                        <EditCapitalSourceDialog
                          source={{
                            id: report.sourceId,
                            name: report.name,
                            kind: report.kind,
                            note: report.note,
                            archived: report.archived,
                          }}
                        />
                      )}
                      <Link href={`/sources/${encodeURIComponent(report.sourceId)}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                        جزئیات
                        <ChevronLeftIcon />
                      </Link>
                    </div>
                  ),
                },
                sortValues: {
                  name: report.name,
                  kind: kindLabels[report.kind] ?? report.kind,
                  flows: bigintSortValue(report.depositsRial - report.withdrawalsRial),
                  cash: bigintSortValue(report.cashRial),
                  equity: bigintSortValue(report.liquidationValueRial),
                  netWorth: bigintSortValue(report.netWorthRial),
                  netProfit: bigintSortValue(report.netProfitRial),
                  twr: report.twr,
                  xirr: report.xirr,
                },
              }))}
            />
          )}

          {archivedReports.length > 0 && (
            <details className="rounded-lg border px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium text-muted-foreground">
                منابع بایگانی‌شده ({formatNumberFa(archivedReports.length)})
              </summary>
              <div className="mt-3">
                <DataTable
                  storageKey="sources-archived"
                  caption="منابع بایگانی‌شده"
                  columns={archivedSourcesColumns}
                  rows={archivedReports.map((report) => ({
                    id: report.sourceId,
                    className: "text-muted-foreground",
                    cells: {
                      name: (
                        <Link href={`/sources/${encodeURIComponent(report.sourceId)}`} className="underline-offset-4 hover:underline">
                          {report.name}
                        </Link>
                      ),
                      netWorth: formatToman(report.netWorthRial),
                      netProfit: <PnlText value={report.netProfitRial} />,
                      actions: (
                        <div className="flex items-center justify-end gap-1">
                          {canWrite && !report.isUnallocated && report.kind !== "unallocated" && (
                            <EditCapitalSourceDialog
                              source={{
                                id: report.sourceId,
                                name: report.name,
                                kind: report.kind,
                                note: report.note,
                                archived: report.archived,
                              }}
                            />
                          )}
                          <Link href={`/sources/${encodeURIComponent(report.sourceId)}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                            جزئیات
                            <ChevronLeftIcon />
                          </Link>
                        </div>
                      ),
                    },
                    sortValues: {
                      name: report.name,
                      netWorth: bigintSortValue(report.netWorthRial),
                      netProfit: bigintSortValue(report.netProfitRial),
                    },
                  }))}
                />
              </div>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function SourcesOverviewSkeleton() {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}
