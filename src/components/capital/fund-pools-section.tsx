import { LandmarkIcon } from "lucide-react";

import { PnlText } from "@/components/portfolio/holdings-table";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>سرمایه‌گذار / منبع</TableHead>
                          <TableHead className="text-end">تعداد واحد</TableHead>
                          <TableHead className="text-end">سهم از صندوق</TableHead>
                          <TableHead className="text-end">کل واریز</TableHead>
                          <TableHead className="text-end">کل برداشت</TableHead>
                          <TableHead className="text-end">ارزش امروز</TableHead>
                          <TableHead className="text-end">سود خالص</TableHead>
                          <TableHead className="text-end">بازده کل / XIRR</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {fund.participants.map((p) => (
                          <TableRow key={p.capitalSourceId}>
                            <TableCell className="font-medium">{p.sourceName}</TableCell>
                            <TableCell className="text-end tabular-nums" dir="ltr">
                              {formatMicroUnits(p.microUnits)}
                            </TableCell>
                            <TableCell className="text-end tabular-nums">{formatPercent(p.ownershipShare).replace(/^[+−]/, "")}</TableCell>
                            <TableCell className="text-end tabular-nums">{formatToman(p.totalSubscribedRial)}</TableCell>
                            <TableCell className="text-end tabular-nums">{formatToman(p.totalRedeemedRial)}</TableCell>
                            <TableCell className="text-end font-medium tabular-nums">{formatToman(p.currentValueRial)}</TableCell>
                            <TableCell className="text-end">
                              <PnlText value={p.netProfitRial} />
                            </TableCell>
                            <TableCell className="text-end tabular-nums text-xs">
                              <div>{formatPercent(p.simpleReturnPct)}</div>
                              {p.xirr !== null && <div className="text-muted-foreground">سالانه: {formatPercent(p.xirr)}</div>}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>

                    <details className="rounded-lg border px-4 py-3">
                      <summary className="cursor-pointer text-sm font-medium">
                        تفکیک مرحله‌به‌مرحلهٔ واریزها (رشد جداگانهٔ واریز اول، دوم، …)
                      </summary>
                      <div className="mt-3 grid gap-3">
                        {fund.participants.map((p) => (
                          <div key={p.capitalSourceId} className="grid gap-1">
                            <div className="text-sm font-medium">{p.sourceName}</div>
                            <Table>
                              <TableHeader>
                                <TableRow>
                                  <TableHead>تاریخ ورود</TableHead>
                                  <TableHead className="text-end">مبلغ اولیه</TableHead>
                                  <TableHead className="text-end">NAV ورود</TableHead>
                                  <TableHead className="text-end">واحد باقی‌مانده</TableHead>
                                  <TableHead className="text-end">ارزش امروز</TableHead>
                                  <TableHead className="text-end">رشد این مرحله</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {p.tranches.map((t) => (
                                  <TableRow key={t.eventId}>
                                    <TableCell className="tabular-nums">{formatJalali(t.date)}</TableCell>
                                    <TableCell className="text-end tabular-nums">{formatToman(t.originalAmountRial)}</TableCell>
                                    <TableCell className="text-end tabular-nums">{formatRial(t.entryNavRial)} ریال</TableCell>
                                    <TableCell className="text-end tabular-nums" dir="ltr">
                                      {formatMicroUnits(t.remainingMicroUnits)}
                                    </TableCell>
                                    <TableCell className="text-end tabular-nums">{formatToman(t.currentValueRial)}</TableCell>
                                    <TableCell className="text-end">
                                      <PnlText value={t.pnlRial} />{" "}
                                      <span className="text-xs text-muted-foreground tabular-nums">({formatPercent(t.returnPct)})</span>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
                        ))}
                      </div>
                    </details>

                    {fund.events.length > 0 && (
                      <details className="rounded-lg border px-4 py-3">
                        <summary className="cursor-pointer text-sm font-medium">تاریخچهٔ صدور و ابطال واحدها</summary>
                        <div className="mt-3">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>تاریخ</TableHead>
                                <TableHead>عملیات</TableHead>
                                <TableHead>منبع</TableHead>
                                <TableHead className="text-end">مبلغ</TableHead>
                                <TableHead className="text-end">NAV</TableHead>
                                <TableHead className="text-end">واحد</TableHead>
                                <TableHead>یادداشت</TableHead>
                                <TableHead />
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {fund.events.toReversed().map((ev) => (
                                <TableRow key={ev.id} className={ev.reversed ? "text-muted-foreground line-through" : undefined}>
                                  <TableCell className="tabular-nums">{formatJalali(ev.date)}</TableCell>
                                  <TableCell>
                                    <Badge variant={ev.kind === "subscription" ? "secondary" : "outline"}>
                                      {ev.kind === "subscription" ? "صدور" : ev.kind === "redemption" ? "ابطال" : "برگشت"}
                                    </Badge>
                                  </TableCell>
                                  <TableCell>{ev.sourceName}</TableCell>
                                  <TableCell className="text-end tabular-nums">{ev.amountRial ? formatToman(ev.amountRial) : ""}</TableCell>
                                  <TableCell className="text-end tabular-nums">{ev.navPerUnitRial ? `${formatRial(ev.navPerUnitRial)} ریال` : ""}</TableCell>
                                  <TableCell className="text-end tabular-nums" dir="ltr">
                                    {ev.units ?? ""}
                                  </TableCell>
                                  <TableCell className="text-xs text-muted-foreground">{ev.note ?? ""}</TableCell>
                                  <TableCell className="text-end">
                                    {canWrite && ev.kind !== "reversal" && !ev.reversed && (
                                      <ReverseFundEventButton
                                        eventId={ev.id}
                                        description={`${ev.kind === "subscription" ? "صدور" : "ابطال"} ${ev.sourceName} در ${formatJalali(ev.date)}`}
                                      />
                                    )}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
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
