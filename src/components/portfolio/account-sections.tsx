import { inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { GiftIcon } from "lucide-react";

import {
  AllocateEntryButton,
  TransferDialog,
  type AccountSourceOption,
  type SymbolHolderOption,
} from "@/components/capital/account-capital-dialogs";
import { EntitlementsTable } from "@/components/import/entitlements-card";
import { entitlementViews } from "@/components/import/entitlement-views";
import { ImportCard, TradeScreenshotDialog } from "@/components/import/import-card";
import { HoldingsTable, PnlText } from "@/components/portfolio/holdings-table";
import { CashDialog, OpeningBalanceForm, ReverseEntryButton, TradeDialog } from "@/components/portfolio/ledger-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { Skeleton } from "@/components/ui/skeleton";
import { instrument } from "@/db/schema";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { accountCapitalSnapshot } from "@/lib/capital/overview";
import { isoToJalali, tehranDate } from "@/lib/dates";
import { formatJalali, formatRial, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { portfolioValuation } from "@/lib/portfolio/overview";
import { listAccounts, loadEntries } from "@/lib/portfolio/service";
import { pendingEntitlementsWithValue } from "@/lib/proposals/entitlements";
import { formatQuantityFa, formatQuantityPlain } from "@/lib/quantity";

const ledgerColumns: DataTableColumn[] = [
  { id: "date", label: "تاریخ", cellClassName: "tabular-nums" },
  { id: "event", label: "رویداد" },
  { id: "symbol", label: "نماد" },
  { id: "quantity", label: "تعداد", align: "end", cellClassName: "tabular-nums" },
  { id: "price", label: "قیمت", align: "end", cellClassName: "tabular-nums" },
  { id: "amount", label: "مبلغ / کارمزد", align: "end", cellClassName: "tabular-nums" },
  { id: "note", label: "یادداشت", cellClassName: "max-w-56 text-xs text-muted-foreground" },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

const kindLabels: Record<string, string> = {
  opening_position: "تراز افتتاحیه",
  opening_cash: "نقد افتتاحیه",
  buy: "خرید",
  sell: "فروش",
  deposit: "واریز",
  withdrawal: "برداشت",
  dividend: "سود نقدی",
  bonus_issue: "سهام جایزه",
  transfer_out: "انتقال خروجی",
  transfer_in: "انتقال ورودی",
  reversal: "برگشت",
};

const getAccountBase = cache(async (id: string) => {
  const { ctx, workspace } = await workspaceCtx();
  const canWrite = roleCan(workspace.role, { portfolio: ["write"] });
  const allAccounts = await listAccounts(ctx);
  const account = allAccounts.find((item) => item.id === id);
  if (!account) notFound();

  const [entries, capitalSnap] = await Promise.all([loadEntries(ctx, [id]), accountCapitalSnapshot(ctx, id)]);
  const reversed = new Set(entries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
  const hasOpening = entries.some((entry) => entry.kind.startsWith("opening_") && !reversed.has(entry.id));
  const today = isoToJalali(tehranDate());

  const otherAccounts = allAccounts
    .filter((item) => item.id !== id)
    .map((item) => ({ id: item.id, title: `${item.holderName} · ${item.brokerName}${item.label ? ` (${item.label})` : ""}` }));
  const sourceOptions: AccountSourceOption[] = capitalSnap.sources.map((s) => ({
    sourceId: s.sourceId,
    name: s.name,
    isUnallocated: s.isUnallocated,
    cashRial: s.cashRial.toString(),
  }));
  const holdersByInsCode: Record<string, SymbolHolderOption[]> = Object.fromEntries(
    Object.entries(capitalSnap.holdersByInsCode).map(([code, list]) => [
      code,
      list.map((h) => ({ sourceId: h.sourceId, name: h.name, isUnallocated: h.isUnallocated, quantity: formatQuantityPlain(h.quantity, code) })),
    ]),
  );

  return {
    ctx,
    canWrite,
    account,
    entries,
    capitalSnap,
    reversed,
    hasOpening,
    today,
    otherAccounts,
    sourceOptions,
    holdersByInsCode,
  };
});

export async function AccountHeaderSection({ id }: { id: string }) {
  const { canWrite, account, entries, reversed, hasOpening, today, otherAccounts, sourceOptions, holdersByInsCode } =
    await getAccountBase(id);

  const existingTrades = entries
    .filter((entry) => !reversed.has(entry.id) && (entry.kind === "buy" || entry.kind === "sell") && entry.insCode && entry.quantity !== null && entry.priceRial !== null)
    .map((entry) => ({
      id: entry.id,
      side: entry.kind as "buy" | "sell",
      date: entry.occurredOn,
      insCode: entry.insCode!,
      quantity: entry.quantity!.toString(),
      priceRial: entry.priceRial!.toString(),
      note: entry.note,
    }));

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
            <TransferDialog
              accountId={id}
              today={today}
              otherAccounts={otherAccounts}
              sources={sourceOptions}
              holdersByInsCode={holdersByInsCode}
            />
            <CashDialog accountId={id} today={today} sources={sourceOptions} />
            <TradeDialog
              accountId={id}
              today={today}
              sources={sourceOptions}
              holdersByInsCode={holdersByInsCode}
              existingTrades={existingTrades}
            />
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
    </>
  );
}

export async function AccountValuationSection({ id }: { id: string }) {
  const { ctx, canWrite, hasOpening, today, capitalSnap } = await getAccountBase(id);
  const [valuation, pendingEntitlements] = await Promise.all([
    hasOpening ? portfolioValuation(ctx, liveSources, [id]) : Promise.resolve(null),
    pendingEntitlementsWithValue(ctx, [id]),
  ]);
  const activeAccountSources = capitalSnap.sources.filter((s) => s.cashRial !== 0n || s.holdings.length > 0);

  return (
    <div className="flex flex-col gap-6">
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

      {hasOpening && valuation && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader>
                <CardDescription>ارزش خالص</CardDescription>
                <CardTitle className="tabular-nums">{formatToman(valuation.totals.netWorthRial)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>سود و زیان باز</CardDescription>
                <CardTitle>
                  <PnlText value={valuation.totals.unrealizedPnlRial} />
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>مانده‌ی نقد</CardDescription>
                <CardTitle className="tabular-nums">{formatToman(valuation.totals.cashRial)}</CardTitle>
              </CardHeader>
            </Card>
          </div>
          {valuation.rows.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>دارایی‌ها</CardTitle>
              </CardHeader>
              <CardContent>
                <HoldingsTable rows={valuation.rows} />
              </CardContent>
            </Card>
          )}
          {activeAccountSources.some((s) => !s.isUnallocated) && (
            <Card>
              <CardHeader>
                <CardTitle>تفکیک منابع سرمایه در این حساب</CardTitle>
                <CardDescription>مانده نقد و سهم هر منبع داخل این کارگزاری. برای جزئیات بازده روی نام هر منبع کلیک کنید.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {activeAccountSources.map((src) => (
                  <div key={src.sourceId} className="rounded-lg border p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/sources/${encodeURIComponent(src.sourceId)}`} className="font-medium underline-offset-4 hover:underline">
                        {src.name}
                      </Link>
                      <span className="tabular-nums text-xs text-muted-foreground">نقد: {formatToman(src.cashRial)}</span>
                    </div>
                    {src.holdings.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {src.holdings.map((h) => (
                          <Badge key={h.insCode} variant="secondary" className="text-xs tabular-nums">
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
        </>
      )}
    </div>
  );
}

export async function AccountLedgerSection({ id }: { id: string }) {
  const { ctx, canWrite, entries, reversed, capitalSnap, sourceOptions } = await getAccountBase(id);
  if (entries.length === 0) return null;

  const insCodes = [...new Set(entries.flatMap((entry) => (entry.insCode ? [entry.insCode] : [])))];
  const symbols = new Map(
    (insCodes.length ? await ctx.db.select({ insCode: instrument.insCode, symbol: instrument.symbol }).from(instrument).where(inArray(instrument.insCode, insCodes)) : []).map(
      (row) => [row.insCode, row.symbol],
    ),
  );

  return (
    <Card id="ledger">
      <CardHeader>
        <CardTitle>دفتر کل</CardTitle>
        <CardDescription>هیچ ردیفی پاک یا ویرایش نمی‌شود؛ برای اصلاح، رویداد را برگردانید و درستش را ثبت کنید. با آیکون برچسب می‌توانید منبع سرمایه هر ردیف را تعیین یا تغییر دهید.</CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable
          storageKey="account-ledger"
          caption="دفتر کل"
          columns={ledgerColumns}
          rows={entries.toReversed().map((entry) => {
            const isReversed = reversed.has(entry.id);
            const symbol = entry.insCode ? (symbols.get(entry.insCode) ?? entry.insCode) : "";
            const entryAllocs = capitalSnap.allocationsByEntry[entry.id] ?? [];
            const isPosEntry =
              entry.kind === "opening_position" ||
              entry.kind === "buy" ||
              entry.kind === "sell" ||
              entry.kind === "bonus_issue" ||
              ((entry.kind === "transfer_out" || entry.kind === "transfer_in") && Boolean(entry.insCode));
            const allocTotal = isPosEntry
              ? entry.quantity
                ? formatQuantityPlain(entry.quantity, entry.insCode)
                : ""
              : (entry.amountRial?.toString() ?? "");
            return {
              id: entry.id,
              className: isReversed ? "text-muted-foreground line-through" : undefined,
              cells: {
                date: formatJalali(entry.occurredOn),
                event: (
                  <>
                    {kindLabels[entry.kind]}
                    {entryAllocs.map((alloc) => (
                      <Badge key={alloc.sourceId} variant="secondary" className="ms-1">
                        {alloc.name}
                        {entryAllocs.length > 1 && (
                          <span className="ms-1 tabular-nums">
                            ({alloc.quantity !== null ? formatQuantityFa(alloc.quantity, entry.insCode) : alloc.amountRial !== null ? formatToman(alloc.amountRial) : ""})
                          </span>
                        )}
                      </Badge>
                    ))}
                    {entry.strategyTags.map((tag) => (
                      <Badge key={tag} variant="outline" className="ms-1">
                        {tag}
                      </Badge>
                    ))}
                  </>
                ),
                symbol,
                quantity: entry.quantity ? formatQuantityFa(entry.quantity, entry.insCode) : "",
                price: entry.priceRial ? formatRial(entry.priceRial) : "",
                amount: (
                  <>
                    {entry.amountRial !== null && formatToman(entry.amountRial)}
                    {entry.feeRial + entry.taxRial > 0n && (
                      <span className="text-xs text-muted-foreground">کارمزد و مالیات {formatToman(entry.feeRial + entry.taxRial)}</span>
                    )}
                  </>
                ),
                note: entry.note ?? "",
                actions: (
                  <div className="flex items-center justify-end gap-1">
                    {canWrite && entry.kind !== "reversal" && !isReversed && allocTotal && (
                      <AllocateEntryButton
                        entryId={entry.id}
                        accountId={id}
                        mode={isPosEntry ? "quantity" : "amount"}
                        insCode={entry.insCode}
                        totalValue={allocTotal}
                        description={`${kindLabels[entry.kind]} ${symbol} در ${formatJalali(entry.occurredOn)}`}
                        sources={sourceOptions}
                        initialSlices={entryAllocs.map((a) => ({
                          sourceId: a.sourceId,
                          quantity: a.quantity !== null ? formatQuantityPlain(a.quantity, entry.insCode) : null,
                          amountRial: a.amountRial?.toString() ?? null,
                        }))}
                      />
                    )}
                    {canWrite && entry.kind !== "reversal" && !isReversed && (
                      <ReverseEntryButton entryId={entry.id} description={`${kindLabels[entry.kind]} ${symbol} در ${formatJalali(entry.occurredOn)}`} />
                    )}
                  </div>
                ),
              },
              sortValues: {
                date: entry.occurredOn,
                event: kindLabels[entry.kind] ?? entry.kind,
                symbol,
                quantity: entry.quantity ? Number(formatQuantityPlain(entry.quantity, entry.insCode)) : null,
                price: bigintSortValue(entry.priceRial),
                amount: bigintSortValue(entry.amountRial),
                note: entry.note ?? "",
              },
            };
          })}
        />
      </CardContent>
    </Card>
  );
}

export function AccountHeaderSkeleton() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" aria-hidden="true">
      <div className="space-y-2">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-4 w-32" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-28 rounded-lg" />
        <Skeleton className="h-8 w-24 rounded-lg" />
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
    </div>
  );
}

export function AccountValuationSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <div className="grid gap-4 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <Card key={index}>
            <CardHeader>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-7 w-36" />
            </CardHeader>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>دارایی‌ها</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-9 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
        </CardContent>
      </Card>
    </div>
  );
}

export function AccountLedgerSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardHeader>
        <CardTitle>دفتر کل</CardTitle>
        <CardDescription>در حال بارگذاری رویدادهای دفتر کل…</CardDescription>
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
