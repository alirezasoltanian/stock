import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRightIcon } from "lucide-react";

import { PnlText } from "@/components/portfolio/holdings-table";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { capitalSourcesOverview } from "@/lib/capital/overview";
import { formatJalali, formatPercent, formatRial, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { formatQuantityFa, formatQuantityPlain } from "@/lib/quantity";

const flowLabels: Record<string, string> = {
  opening_cash: "نقد افتتاحیه",
  opening_position: "سهم افتتاحیه",
  deposit: "واریز سرمایه",
  withdrawal: "برداشت سرمایه",
  reallocation_in: "انتقال داخلی ورودی",
  reallocation_out: "انتقال داخلی خروجی",
  transfer_in: "انتقال از کارگزاری دیگر",
  transfer_out: "انتقال به کارگزاری دیگر",
};

const sourceHoldingsColumns: DataTableColumn[] = [
  { id: "symbol", label: "نماد", cellClassName: "font-medium" },
  { id: "quantity", label: "تعداد", align: "end", cellClassName: "tabular-nums" },
  { id: "avgPrice", label: "میانگین خرید (ریال)", align: "end", cellClassName: "tabular-nums" },
  { id: "price", label: "قیمت پایانی (ریال)", align: "end", cellClassName: "tabular-nums" },
  { id: "value", label: "ارزش خالص", align: "end", cellClassName: "tabular-nums" },
  { id: "pnl", label: "سود و زیان باز", align: "end" },
];

const sourceCashFlowsColumns: DataTableColumn[] = [
  { id: "date", label: "تاریخ", cellClassName: "tabular-nums" },
  { id: "kind", label: "رویداد" },
  { id: "amount", label: "مبلغ", align: "end", cellClassName: "tabular-nums" },
  { id: "note", label: "یادداشت", cellClassName: "text-xs text-muted-foreground" },
];

export async function SourceDetailSection({ sourceId }: { sourceId: string }) {
  const { ctx } = await workspaceCtx();
  const { reports } = await capitalSourcesOverview(ctx, liveSources, { includeArchived: true });
  const report = reports.find((item) => item.sourceId === sourceId);
  if (!report) notFound();

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{report.name}</h1>
          {report.note && <p className="text-sm text-muted-foreground">{report.note}</p>}
        </div>
        <Link href="/sources" className={buttonVariants({ variant: "outline", size: "sm" })}>
          <ArrowRightIcon /> بازگشت به منابع سرمایه
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardDescription>ارزش کل فعلی</CardDescription>
            <CardTitle className="tabular-nums">{formatToman(report.netWorthRial)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            نقد: {formatToman(report.cashRial)} · سهام: {formatToman(report.liquidationValueRial)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>سود و زیان خالص کل</CardDescription>
            <CardTitle>
              <PnlText value={report.netProfitRial} />
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            باز: {formatToman(report.unrealizedPnlRial)} · قطعی: {formatToman(report.realizedPnlRial)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>بازده زمانی (TWR)</CardDescription>
            <CardTitle className="tabular-nums">{formatPercent(report.twr)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">عملکرد خالص معاملات بدون اثر تاریخ واریزها</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>بازده واقعی سالانه (XIRR)</CardDescription>
            <CardTitle className="tabular-nums">{formatPercent(report.xirr)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            واریز: {formatToman(report.depositsRial)} · برداشت: {formatToman(report.withdrawalsRial)}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>دارایی‌های فعلی این منبع</CardTitle>
          <CardDescription>سهم‌هایی که با پول این منبع خریداری و نگهداری شده‌اند.</CardDescription>
        </CardHeader>
        <CardContent>
          {report.holdings.length === 0 ? (
            <p className="text-sm text-muted-foreground">این منبع در حال حاضر سهم بازی ندارد.</p>
          ) : (
            <DataTable
              storageKey="source-detail-holdings"
              caption="دارایی‌های فعلی منبع"
              columns={sourceHoldingsColumns}
              rows={report.holdings.map((h) => ({
                id: h.insCode,
                cells: {
                  symbol: (
                    <>
                      {h.symbol}
                      {h.name && <span className="ms-2 text-xs text-muted-foreground">{h.name}</span>}
                    </>
                  ),
                  quantity: formatQuantityFa(h.quantity, h.insCode),
                  avgPrice: formatRial(h.avgPriceRial),
                  price: h.priceRial !== null ? formatRial(h.priceRial) : "—",
                  value: h.liquidationValueRial !== null ? formatToman(h.liquidationValueRial) : "—",
                  pnl: h.unrealizedPnlRial !== null ? <PnlText value={h.unrealizedPnlRial} /> : "—",
                },
                sortValues: {
                  symbol: h.symbol,
                  quantity: Number(formatQuantityPlain(h.quantity, h.insCode)),
                  avgPrice: bigintSortValue(h.avgPriceRial),
                  price: bigintSortValue(h.priceRial),
                  value: bigintSortValue(h.liquidationValueRial),
                  pnl: bigintSortValue(h.unrealizedPnlRial),
                },
              }))}
            />
          )}
        </CardContent>
      </Card>

      {report.byAccount.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>تفکیک به حساب کارگزاری</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            {report.byAccount.map((acc) => (
              <div key={acc.accountId} className="rounded-lg border p-4">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/accounts/${acc.accountId}`} className="font-medium underline-offset-4 hover:underline">
                    {acc.accountLabel}
                  </Link>
                  <span className="text-sm tabular-nums">نقد: {formatToman(acc.cashRial)}</span>
                </div>
                {acc.holdings.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {acc.holdings.map((h) => (
                      <Badge key={h.insCode} variant="secondary" className="tabular-nums">
                        {h.symbol}: {formatQuantityFa(h.quantity, h.insCode)}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>خط زمانی ورود و خروج سرمایه</CardTitle>
          <CardDescription>تاریخ و مبلغ تمام واریزها، برداشت‌ها و انتقال‌های داخلی این منبع.</CardDescription>
        </CardHeader>
        <CardContent>
          {report.cashFlows.length === 0 ? (
            <p className="text-sm text-muted-foreground">جریان نقدی مستقیمی ثبت نشده است.</p>
          ) : (
            <DataTable
              storageKey="source-detail-cashflows"
              caption="خط زمانی ورود و خروج سرمایه"
              columns={sourceCashFlowsColumns}
              rows={report.cashFlows.toReversed().map((flow, idx) => ({
                id: `${flow.entryId}-${idx}`,
                cells: {
                  date: formatJalali(flow.date),
                  kind: <Badge variant={flow.amountRial >= 0n ? "secondary" : "outline"}>{flowLabels[flow.kind] ?? flow.kind}</Badge>,
                  amount: <PnlText value={flow.amountRial} />,
                  note: flow.note ?? "",
                },
                sortValues: {
                  date: flow.date,
                  kind: flowLabels[flow.kind] ?? flow.kind,
                  amount: bigintSortValue(flow.amountRial),
                  note: flow.note ?? "",
                },
              }))}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function SourceDetailSkeleton() {
  return (
    <div className="grid gap-6">
      <Skeleton className="h-12 w-64 rounded-lg" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
      </div>
      <Skeleton className="h-56 rounded-xl" />
    </div>
  );
}
