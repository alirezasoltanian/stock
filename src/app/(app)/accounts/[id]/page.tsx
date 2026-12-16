import type { Metadata } from "next";
import { inArray } from "drizzle-orm";
import { notFound } from "next/navigation";

import { GiftIcon } from "lucide-react";

import { EntitlementsTable } from "@/components/import/entitlements-card";
import { entitlementViews } from "@/components/import/entitlement-views";
import { ImportCard, TradeScreenshotDialog } from "@/components/import/import-card";
import { HoldingsTable, PnlText } from "@/components/portfolio/holdings-table";
import { CashDialog, OpeningBalanceForm, ReverseEntryButton, TradeDialog } from "@/components/portfolio/ledger-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { instrument } from "@/db/schema";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { isoToJalali, tehranDate } from "@/lib/dates";
import { formatJalali, formatNumberFa, formatRial, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { portfolioOverview } from "@/lib/portfolio/overview";
import { listAccounts, loadEntries } from "@/lib/portfolio/service";
import { pendingEntitlementsWithValue } from "@/lib/proposals/entitlements";

export const metadata: Metadata = { title: "حساب" };

const kindLabels: Record<string, string> = {
  opening_position: "تراز افتتاحیه",
  opening_cash: "نقد افتتاحیه",
  buy: "خرید",
  sell: "فروش",
  deposit: "واریز",
  withdrawal: "برداشت",
  dividend: "سود نقدی",
  bonus_issue: "سهام جایزه",
  reversal: "برگشت",
};

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, workspace } = await workspaceCtx();
  const canWrite = roleCan(workspace.role, { portfolio: ["write"] });
  const account = (await listAccounts(ctx)).find((item) => item.id === id);
  if (!account) notFound();

  const [entries, overview, pendingEntitlements] = await Promise.all([
    loadEntries(ctx, [id]),
    portfolioOverview(ctx, liveSources, [id]),
    pendingEntitlementsWithValue(ctx, [id]),
  ]);
  const insCodes = [...new Set(entries.flatMap((entry) => (entry.insCode ? [entry.insCode] : [])))];
  const symbols = new Map(
    (insCodes.length ? await ctx.db.select({ insCode: instrument.insCode, symbol: instrument.symbol }).from(instrument).where(inArray(instrument.insCode, insCodes)) : []).map(
      (row) => [row.insCode, row.symbol],
    ),
  );
  const reversed = new Set(entries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
  const hasOpening = entries.some((entry) => entry.kind.startsWith("opening_") && !reversed.has(entry.id));
  const today = isoToJalali(tehranDate());
  const { totals } = overview;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">
            {account.holderName} · {account.brokerName}
          </h1>
          {account.label && <p className="text-sm text-muted-foreground">{account.label}</p>}
        </div>
        {canWrite && hasOpening && (
          <div className="flex flex-wrap gap-2">
            <TradeScreenshotDialog accountId={id} />
            <CashDialog accountId={id} today={today} />
            <TradeDialog accountId={id} today={today} />
          </div>
        )}
      </div>

      {!hasOpening && canWrite && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>تراز افتتاحیه</CardTitle>
              <CardDescription>
                وضعیت فعلی حساب را از کارگزاری بیاورید. فایل یا تصویر خوانده می‌شود و قبل از ثبت، همه‌چیز را برای تأیید به شما نشان می‌دهد.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ImportCard accountId={id} />
            </CardContent>
          </Card>
          <details className="rounded-xl border px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium">یا دستی وارد کنید</summary>
            <div className="pt-4">
              <OpeningBalanceForm accountId={id} today={today} />
            </div>
          </details>
        </>
      )}

      {pendingEntitlements.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GiftIcon className="size-4" /> در انتظار واریز
            </CardTitle>
            <CardDescription>
              سهام جایزه و حق تقدمی که به این حساب تعلق گرفته ولی هنوز واریز نشده. در ارزش حساب حساب نمی‌شوند؛ وقتی در کارگزاری دیدید،
              «واریز شد» را بزنید.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EntitlementsTable items={entitlementViews(pendingEntitlements)} today={today} editable={canWrite} />
          </CardContent>
        </Card>
      )}

      {hasOpening && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader>
                <CardDescription>ارزش خالص</CardDescription>
                <CardTitle className="tabular-nums">{formatToman(totals.netWorthRial)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>سود و زیان باز</CardDescription>
                <CardTitle>
                  <PnlText value={totals.unrealizedPnlRial} />
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>مانده‌ی نقد</CardDescription>
                <CardTitle className="tabular-nums">{formatToman(totals.cashRial)}</CardTitle>
              </CardHeader>
            </Card>
          </div>
          {overview.rows.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>دارایی‌ها</CardTitle>
              </CardHeader>
              <CardContent>
                <HoldingsTable rows={overview.rows} />
              </CardContent>
            </Card>
          )}
        </>
      )}

      {entries.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>دفتر کل</CardTitle>
            <CardDescription>هیچ ردیفی پاک یا ویرایش نمی‌شود؛ برای اصلاح، رویداد را برگردانید و درستش را ثبت کنید.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>تاریخ</TableHead>
                  <TableHead>رویداد</TableHead>
                  <TableHead>نماد</TableHead>
                  <TableHead className="text-end">تعداد</TableHead>
                  <TableHead className="text-end">قیمت</TableHead>
                  <TableHead className="text-end">مبلغ / کارمزد</TableHead>
                  <TableHead>یادداشت</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.toReversed().map((entry) => {
                  const isReversed = reversed.has(entry.id);
                  const symbol = entry.insCode ? (symbols.get(entry.insCode) ?? entry.insCode) : "";
                  return (
                    <TableRow key={entry.id} className={isReversed ? "text-muted-foreground line-through" : undefined}>
                      <TableCell className="tabular-nums">{formatJalali(entry.occurredOn)}</TableCell>
                      <TableCell>
                        {kindLabels[entry.kind]}
                        {entry.strategyTags.map((tag) => (
                          <Badge key={tag} variant="outline" className="ms-1">
                            {tag}
                          </Badge>
                        ))}
                      </TableCell>
                      <TableCell>{symbol}</TableCell>
                      <TableCell className="text-end tabular-nums">{entry.quantity ? formatNumberFa(entry.quantity) : ""}</TableCell>
                      <TableCell className="text-end tabular-nums">{entry.priceRial ? formatRial(entry.priceRial) : ""}</TableCell>
                      <TableCell className="text-end tabular-nums">
                        {entry.amountRial !== null && formatToman(entry.amountRial)}
                        {entry.feeRial + entry.taxRial > 0n && (
                          <span className="text-xs text-muted-foreground">کارمزد و مالیات {formatToman(entry.feeRial + entry.taxRial)}</span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-56 text-xs text-muted-foreground">{entry.note ?? ""}</TableCell>
                      <TableCell className="text-end">
                        {canWrite && entry.kind !== "reversal" && !isReversed && (
                          <ReverseEntryButton entryId={entry.id} description={`${kindLabels[entry.kind]} ${symbol} در ${formatJalali(entry.occurredOn)}`} />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}
