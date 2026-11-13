import type { Metadata } from "next";
import { inArray } from "drizzle-orm";
import { notFound } from "next/navigation";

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

  const [entries, overview] = await Promise.all([loadEntries(ctx, [id]), portfolioOverview(ctx, liveSources, [id])]);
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
          <div className="flex gap-2">
            <CashDialog accountId={id} today={today} />
            <TradeDialog accountId={id} today={today} />
          </div>
        )}
      </div>

      {!hasOpening && canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>تراز افتتاحیه</CardTitle>
            <CardDescription>وضعیت فعلی حساب را از پنل کارگزاری وارد کنید: هر نماد با تعداد و میانگین قیمت، و مانده‌ی نقد.</CardDescription>
          </CardHeader>
          <CardContent>
            <OpeningBalanceForm accountId={id} today={today} />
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
