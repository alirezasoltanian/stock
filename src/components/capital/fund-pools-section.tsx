import { LandmarkIcon } from "lucide-react";

import { PnlText } from "@/components/portfolio/holdings-table";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { formatMicroUnits } from "@/lib/capital/fund-engine";
import { getFundPoolOverview, listFundPools } from "@/lib/capital/fund-service";
import { listCapitalSources } from "@/lib/capital/service";
import { isoToJalali, tehranDate } from "@/lib/dates";
import { formatJalali, formatPercent, formatRial, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { listAccounts, listPortfolios } from "@/lib/portfolio/service";

import { FundUnitEventDialog, NewFundPoolDialog, ReverseFundEventButton } from "./capital-dialogs";

const fundParticipantsColumns: DataTableColumn[] = [
  { id: "sourceName", label: "سرمایه‌گذار / منبع", cellClassName: "font-medium" },
  { id: "units", label: "تعداد واحد", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "share", label: "سهم از صندوق", align: "end", cellClassName: "tabular-nums" },
  { id: "subscribed", label: "کل واریز", align: "end", cellClassName: "tabular-nums" },
  { id: "redeemed", label: "کل برداشت", align: "end", cellClassName: "tabular-nums" },
  { id: "currentValue", label: "ارزش امروز", align: "end", cellClassName: "font-medium tabular-nums" },
  { id: "netProfit", label: "سود خالص", align: "end" },
  { id: "returnPct", label: "بازده کل / XIRR", align: "end", cellClassName: "tabular-nums text-xs" },
];

const fundTranchesColumns: DataTableColumn[] = [
  { id: "date", label: "تاریخ ورود", cellClassName: "tabular-nums" },
  { id: "originalAmount", label: "مبلغ اولیه", align: "end", cellClassName: "tabular-nums" },
  { id: "entryNav", label: "NAV ورود", align: "end", cellClassName: "tabular-nums" },
  { id: "remainingUnits", label: "واحد باقی‌مانده", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "currentValue", label: "ارزش امروز", align: "end", cellClassName: "tabular-nums" },
  { id: "growth", label: "رشد این مرحله", align: "end" },
];

const fundEventsColumns: DataTableColumn[] = [
  { id: "date", label: "تاریخ", cellClassName: "tabular-nums" },
  { id: "kind", label: "عملیات" },
  { id: "sourceName", label: "منبع" },
  { id: "amount", label: "مبلغ", align: "end", cellClassName: "tabular-nums" },
  { id: "nav", label: "NAV", align: "end", cellClassName: "tabular-nums" },
  { id: "units", label: "واحد", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "note", label: "یادداشت", cellClassName: "text-xs text-muted-foreground" },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

export async function FundPoolsSection() {
  const { ctx, workspace } = await workspaceCtx();
  const canWrite = roleCan(workspace.role, { portfolio: ["write"] });
  const [pools, sources, accounts, portfolios] = await Promise.all([
    listFundPools(ctx),
    listCapitalSources(ctx),
    listAccounts(ctx),
    listPortfolios(ctx),
  ]);

  const overviews = await Promise.all(pools.map((pool) => getFundPoolOverview(ctx, liveSources, pool.id)));
  const accountOptions = accounts.map((a) => ({
    id: a.id,
    title: `${a.holderName} · ${a.brokerName}${a.label ? ` (${a.label})` : ""}`,
  }));
  const accountOptionById = new Map(accountOptions.map((a) => [a.id, a]));
  const sourceOptions = sources.map((s) => ({ id: s.id, name: s.name }));
  const today = isoToJalali(tehranDate());

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">صندوق‌های مشترک (مدل واحدی / NAV)</h2>
          <p className="text-sm text-muted-foreground">
            مناسب وقتی است که پول چند نفر از خانواده یکجا معامله می‌شود و می‌خواهید سهم هر واریز در هر تاریخی با قیمت واحد روز دقیقاً جدا بماند.
          </p>
        </div>
        {canWrite && (accounts.length > 0 || portfolios.length > 0) && (
          <NewFundPoolDialog accounts={accountOptions} portfolios={portfolios.map((p) => ({ id: p.id, name: p.name }))} />
        )}
      </div>

      {overviews.length === 0 ? (
        <Card>
          <CardContent className="pt-6">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LandmarkIcon />
                </EmptyMedia>
                <EmptyTitle>هنوز صندوق واحدی ساخته نشده</EmptyTitle>
                <EmptyDescription>
                  اگر پول چند نفر (مثلاً خاله و دایی) را یکجا در یک حساب یا پورتفولیو مدیریت می‌کنید، یک صندوق واحدی بسازید تا ورود و خروج هر نفر با قیمت واحد (NAV) حساب شود.
                </EmptyDescription>
              </EmptyHeader>
              {canWrite && (accounts.length > 0 || portfolios.length > 0) && (
                <EmptyContent>
                  <NewFundPoolDialog accounts={accountOptions} portfolios={portfolios.map((p) => ({ id: p.id, name: p.name }))} />
                </EmptyContent>
              )}
            </Empty>
          </CardContent>
        </Card>
      ) : (
        overviews.map((fund) => {
          const poolAccounts = fund.accountIds
            .map((id) => accountOptionById.get(id))
            .filter((item): item is { id: string; title: string } => Boolean(item));
          return (
            <Card key={fund.pool.id}>
              <CardHeader>
                <CardTitle>{fund.pool.name}</CardTitle>
                <CardDescription>
                  ارزش کل سبد: {formatToman(fund.currentNetWorthRial)} · قیمت هر واحد (NAV): {formatRial(fund.currentNavPerUnitRial)} ریال · کل واحدها:{" "}
                  <span dir="ltr" className="inline-block tabular-nums">
                    {formatMicroUnits(fund.totalMicroUnits)}
                  </span>
                </CardDescription>
                {canWrite && (
                  <CardAction>
                    <FundUnitEventDialog
                      fundPoolId={fund.pool.id}
                      poolName={fund.pool.name}
                      liveNavRial={fund.currentNavPerUnitRial.toString()}
                      sources={sourceOptions}
                      poolAccounts={poolAccounts}
                      today={today}
                    />
                  </CardAction>
                )}
              </CardHeader>
              <CardContent className="grid gap-4">
                {fund.participants.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    هنوز واحدی صادر نشده است. اولین ورود سرمایه را ثبت کنید تا واحدها با قیمت پایه {formatRial(fund.pool.initialUnitPriceRial)} ریال صادر شوند.
                  </p>
                ) : (
                  <div className="grid gap-4">
                    <DataTable
                      storageKey="fund-pool-participants"
                      caption={`سرمایه‌گذاران ${fund.pool.name}`}
                      columns={fundParticipantsColumns}
                      rows={fund.participants.map((p) => ({
                        id: p.capitalSourceId,
                        cells: {
                          sourceName: p.sourceName,
                          units: formatMicroUnits(p.microUnits),
                          share: formatPercent(p.ownershipShare).replace(/^[+−]/, ""),
                          subscribed: formatToman(p.totalSubscribedRial),
                          redeemed: formatToman(p.totalRedeemedRial),
                          currentValue: formatToman(p.currentValueRial),
                          netProfit: <PnlText value={p.netProfitRial} />,
                          returnPct: (
                            <>
                              <div>{formatPercent(p.simpleReturnPct)}</div>
                              {p.xirr !== null && <div className="text-muted-foreground">سالانه: {formatPercent(p.xirr)}</div>}
                            </>
                          ),
                        },
                        sortValues: {
                          sourceName: p.sourceName,
                          units: bigintSortValue(p.microUnits),
                          share: p.ownershipShare,
                          subscribed: bigintSortValue(p.totalSubscribedRial),
                          redeemed: bigintSortValue(p.totalRedeemedRial),
                          currentValue: bigintSortValue(p.currentValueRial),
                          netProfit: bigintSortValue(p.netProfitRial),
                          returnPct: p.simpleReturnPct,
                        },
                      }))}
                    />

                    <details className="rounded-lg border px-4 py-3">
                      <summary className="cursor-pointer text-sm font-medium">
                        تفکیک مرحله‌به‌مرحلهٔ واریزها (رشد جداگانهٔ واریز اول، دوم، …)
                      </summary>
                      <div className="mt-3 grid gap-3">
                        {fund.participants.map((p) => (
                          <div key={p.capitalSourceId} className="grid gap-1">
                            <div className="text-sm font-medium">{p.sourceName}</div>
                            <DataTable
                              storageKey="fund-pool-tranches"
                              caption={`واریزهای ${p.sourceName}`}
                              columns={fundTranchesColumns}
                              rows={p.tranches.map((t) => ({
                                id: t.eventId,
                                cells: {
                                  date: formatJalali(t.date),
                                  originalAmount: formatToman(t.originalAmountRial),
                                  entryNav: `${formatRial(t.entryNavRial)} ریال`,
                                  remainingUnits: formatMicroUnits(t.remainingMicroUnits),
                                  currentValue: formatToman(t.currentValueRial),
                                  growth: (
                                    <>
                                      <PnlText value={t.pnlRial} />{" "}
                                      <span className="text-xs text-muted-foreground tabular-nums">({formatPercent(t.returnPct)})</span>
                                    </>
                                  ),
                                },
                                sortValues: {
                                  date: t.date,
                                  originalAmount: bigintSortValue(t.originalAmountRial),
                                  entryNav: bigintSortValue(t.entryNavRial),
                                  remainingUnits: bigintSortValue(t.remainingMicroUnits),
                                  currentValue: bigintSortValue(t.currentValueRial),
                                  growth: bigintSortValue(t.pnlRial),
                                },
                              }))}
                            />
                          </div>
                        ))}
                      </div>
                    </details>

                    {fund.events.length > 0 && (
                      <details className="rounded-lg border px-4 py-3">
                        <summary className="cursor-pointer text-sm font-medium">تاریخچهٔ صدور و ابطال واحدها</summary>
                        <div className="mt-3">
                          <DataTable
                            storageKey="fund-pool-events"
                            caption={`تاریخچهٔ واحدهای ${fund.pool.name}`}
                            columns={fundEventsColumns}
                            rows={fund.events.toReversed().map((ev) => {
                              const kindLabel = ev.kind === "subscription" ? "صدور" : ev.kind === "redemption" ? "ابطال" : "برگشت";
                              const parsedUnits = ev.units ? Number(ev.units.replace(/,/g, "")) : Number.NaN;
                              return {
                                id: ev.id,
                                className: ev.reversed ? "text-muted-foreground line-through" : undefined,
                                cells: {
                                  date: formatJalali(ev.date),
                                  kind: <Badge variant={ev.kind === "subscription" ? "secondary" : "outline"}>{kindLabel}</Badge>,
                                  sourceName: ev.sourceName,
                                  amount: ev.amountRial ? formatToman(ev.amountRial) : "",
                                  nav: ev.navPerUnitRial ? `${formatRial(ev.navPerUnitRial)} ریال` : "",
                                  units: ev.units ?? "",
                                  note: ev.note ?? "",
                                  actions:
                                    canWrite && ev.kind !== "reversal" && !ev.reversed ? (
                                      <ReverseFundEventButton
                                        eventId={ev.id}
                                        description={`${ev.kind === "subscription" ? "صدور" : "ابطال"} ${ev.sourceName} در ${formatJalali(ev.date)}`}
                                      />
                                    ) : null,
                                },
                                sortValues: {
                                  date: ev.date,
                                  kind: kindLabel,
                                  sourceName: ev.sourceName,
                                  amount: bigintSortValue(ev.amountRial),
                                  nav: bigintSortValue(ev.navPerUnitRial),
                                  units: Number.isNaN(parsedUnits) ? ev.units ?? "" : parsedUnits,
                                  note: ev.note ?? "",
                                },
                              };
                            })}
                          />
                        </div>
                      </details>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}

export function FundPoolsSkeleton() {
  return <Skeleton className="h-56 rounded-xl" />;
}
