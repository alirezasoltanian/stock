import { inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangleIcon, GiftIcon, ShieldAlertIcon } from "lucide-react";

import { CashProposalReview } from "@/components/import/cash-proposal-review";
import { ProposalReview } from "@/components/import/proposal-review";
import { TradeProposalReview } from "@/components/import/trade-proposal-review";
import { TransferProposalReview } from "@/components/import/transfer-proposal-review";
import { proposalStatusLabels as statusLabels } from "@/components/import/status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { instrument } from "@/db/schema";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { accountCapitalSnapshot } from "@/lib/capital/overview";
import { listCapitalSources } from "@/lib/capital/service";
import { isoToJalali } from "@/lib/dates";
import { formatJalali, formatNumberFa, formatRial, formatToman } from "@/lib/format";
import { evaluatePersonalRules } from "@/lib/journal/rules-engine";
import { buildPortfolioRuleSnapshot, listPersonalRules } from "@/lib/journal/service";
import { liveSources } from "@/lib/market/sources";
import { listAccounts } from "@/lib/portfolio/service";
import { getProposal } from "@/lib/proposals/service";
import { formatQuantityFa, formatQuantityPlain, isCryptoInsCode, tradeValueRial } from "@/lib/quantity";

export const metadata: Metadata = { title: "بازبینی پیشنهاد" };

export default async function ProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, workspace } = await workspaceCtx({ proposal: ["read"] });
  const item = await getProposal(ctx, id).catch(() => null);
  if (!item) notFound();

  const [accounts, capitalSources, capitalSnap] = await Promise.all([
    listAccounts(ctx),
    listCapitalSources(ctx, { includeArchived: true }),
    accountCapitalSnapshot(ctx, item.payload.accountId),
  ]);
  const accountById = new Map(accounts.map((row) => [row.id, row]));
  const sourceNameById = new Map(capitalSources.map((row) => [row.id, row.name]));
  const sourceOptions = capitalSnap.sources.map((s) => ({
    sourceId: s.sourceId,
    name: s.name,
    isUnallocated: s.isUnallocated,
    cashRial: s.cashRial.toString(),
  }));
  const holdersByInsCode = Object.fromEntries(
    Object.entries(capitalSnap.holdersByInsCode).map(([code, list]) => [
      code,
      list.map((h) => ({ sourceId: h.sourceId, name: h.name, isUnallocated: h.isUnallocated, quantity: formatQuantityPlain(h.quantity, code) })),
    ]),
  );
  const account = accountById.get(item.payload.accountId);
  const expired = item.status === "pending" && item.expiresAt <= new Date();
  const status = expired ? "expired" : item.status;
  const editable = status === "pending" && roleCan(workspace.role, { proposal: ["approve"] });

  const header = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{item.title}</h1>
          {account && (
            <p className="text-sm text-muted-foreground">
              برای حساب{" "}
              <Link href={`/accounts/${account.id}`} className="underline underline-offset-4">
                {account.holderName} · {account.brokerName}
              </Link>
            </p>
          )}
        </div>
        <Badge variant={statusLabels[status].variant}>{statusLabels[status].label}</Badge>
      </div>

      {item.status === "failed" && item.error && (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>ثبت نشد و هیچ چیزی در دفتر کل نوشته نشد</AlertTitle>
          <AlertDescription>{item.error}</AlertDescription>
        </Alert>
      )}
      {item.payload.warnings.length > 0 && (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>قبل از تأیید بخوانید</AlertTitle>
          <AlertDescription>
            <ul className="list-disc ps-4">
              {item.payload.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </>
  );

  if (item.kind === "transfer") {
    const { payload } = item;
    const transferKindLabels: Record<typeof payload.transferKind, string> = {
      broker_cash: "انتقال نقد بین کارگزاری‌ها",
      broker_share: "انتقال سهم (تغییر کارگزار ناظر)",
      source_cash: "انتقال داخلی نقد بین منابع",
      source_share: "انتقال داخلی سهم بین منابع",
    };
    const fromAcc = accountById.get(payload.fromAccountId);
    const toAcc = payload.toAccountId ? accountById.get(payload.toAccountId) : undefined;
    const isShare = payload.transferKind === "broker_share" || payload.transferKind === "source_share";
    const unitWord = isCryptoInsCode(payload.insCode) ? "واحد" : "سهم";
    const assetSummary = isShare
      ? `${formatQuantityFa(payload.quantity ?? 0n, payload.insCode)} ${unitWord} ${payload.symbol || payload.insCode || ""}`
      : formatToman(payload.amountRial ?? 0n);

    return (
      <>
        {header}
        <Card>
          <CardHeader>
            <CardTitle>جزئیات انتقال</CardTitle>
            <CardDescription>با تأیید، انتقال بدون سود/زیان ساختگی و با حفظ بهای تمام‌شده و منابع سرمایه ثبت می‌شود.</CardDescription>
          </CardHeader>
          <CardContent>
            <TransferProposalReview
              proposalId={item.id}
              editable={editable}
              details={{
                kindLabel: transferKindLabels[payload.transferKind],
                fromAccount: fromAcc ? `${fromAcc.holderName} · ${fromAcc.brokerName}` : payload.fromAccountId,
                toAccount: toAcc ? `${toAcc.holderName} · ${toAcc.brokerName}` : null,
                dateJalali: formatJalali(payload.date),
                arrivalDateJalali: payload.arrivalDate ? formatJalali(payload.arrivalDate) : null,
                assetSummary,
                fromSource: payload.fromSourceId ? (sourceNameById.get(payload.fromSourceId) ?? payload.fromSourceName) : payload.fromSourceName || null,
                toSource: payload.toSourceId ? (sourceNameById.get(payload.toSourceId) ?? payload.toSourceName) : payload.toSourceName || null,
                allocations: payload.allocations.map((a) => {
                  const label = (a.capitalSourceId ? sourceNameById.get(a.capitalSourceId) : null) ?? a.sourceName;
                  const amount = a.quantity ? `${formatQuantityFa(a.quantity, payload.insCode)} ${unitWord}` : a.amountRial ? formatToman(a.amountRial) : "";
                  return amount ? `${label} (${amount})` : label;
                }),
                note: payload.note,
              }}
            />
          </CardContent>
        </Card>
      </>
    );
  }

  if (item.kind === "cash_move") {
    const included = item.payload.moves.filter((move) => !move.excluded);
    const inflow = included.filter((move) => move.kind !== "withdrawal").reduce((sum, move) => sum + move.amountRial, 0n);
    const outflow = included.filter((move) => move.kind === "withdrawal").reduce((sum, move) => sum + move.amountRial, 0n);

    return (
      <>
        {header}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardDescription>ردیف برای ثبت</CardDescription>
              <CardTitle className="tabular-nums">{formatNumberFa(included.length)}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>جمع واریز و سود نقدی</CardDescription>
              <CardTitle className="tabular-nums">{formatToman(inflow)}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>جمع برداشت</CardDescription>
              <CardTitle className="tabular-nums">{formatToman(outflow)}</CardTitle>
            </CardHeader>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>جابه‌جایی‌های نقد</CardTitle>
            <CardDescription>قبل از تأیید می‌توانید مبلغ (به ریال)، تاریخ، تگ و یادداشت را ویرایش کنید.</CardDescription>
          </CardHeader>
          <CardContent>
            <CashProposalReview
              proposalId={item.id}
              editable={editable}
              sources={sourceOptions}
              moves={item.payload.moves.map((move) => ({
                kind: move.kind,
                date: isoToJalali(move.date),
                amountRial: move.amountRial.toString(),
                strategyTags: move.strategyTags.join("، "),
                allocations: move.allocations.map((a) => ({
                  capitalSourceId: a.capitalSourceId,
                  sourceName: (a.capitalSourceId ? sourceNameById.get(a.capitalSourceId) : null) ?? a.sourceName,
                  value: a.amountRial?.toString() ?? "",
                })),
                note: move.note,
                excluded: move.excluded,
              }))}
            />
          </CardContent>
        </Card>
      </>
    );
  }

  if (item.kind === "trade_import") {
    const included = item.payload.trades.filter((trade) => !trade.excluded);
    const buyValue = included
      .filter((trade) => trade.side === "buy")
      .reduce((sum, trade) => sum + tradeValueRial(trade.quantity, trade.priceRial, trade.insCode), 0n);
    const sellValue = included
      .filter((trade) => trade.side === "sell")
      .reduce((sum, trade) => sum + tradeValueRial(trade.quantity, trade.priceRial, trade.insCode), 0n);

    const ruleAlerts: { key: string; symbol: string; title: string; severity: "warn" | "hard"; status: "fail" | "needs_check"; message: string }[] = [];
    if (status === "pending" && included.length > 0) {
      const rules = (await listPersonalRules(ctx)).filter((rule) => rule.active);
      if (rules.length > 0) {
        const insCodes = included.flatMap((trade) => (trade.insCode ? [trade.insCode] : []));
        const [snapshot, sectors] = await Promise.all([
          buildPortfolioRuleSnapshot(ctx, liveSources),
          insCodes.length
            ? ctx.db.select({ insCode: instrument.insCode, sectorName: instrument.sectorName }).from(instrument).where(inArray(instrument.insCode, insCodes))
            : Promise.resolve([]),
        ]);
        const sectorBy = new Map(sectors.map((row) => [row.insCode, row.sectorName]));
        for (const [idx, trade] of included.entries()) {
          const evaluations = evaluatePersonalRules(
            rules,
            {
              side: trade.side,
              insCode: trade.insCode,
              symbol: trade.symbol,
              sectorName: trade.insCode ? (sectorBy.get(trade.insCode) ?? null) : null,
              quantity: trade.quantity,
              priceRial: trade.priceRial,
            },
            snapshot,
          );
          for (const evaluation of evaluations) {
            if (evaluation.status !== "pass") {
              ruleAlerts.push({
                key: `${idx}-${evaluation.ruleId}`,
                symbol: trade.symbol,
                title: evaluation.title,
                severity: evaluation.severity,
                status: evaluation.status,
                message: evaluation.message,
              });
            }
          }
        }
      }
    }

    return (
      <>
        {header}
        {ruleAlerts.length > 0 && (
          <Alert variant={ruleAlerts.some((alert) => alert.status === "fail" && alert.severity === "hard") ? "destructive" : "default"}>
            <ShieldAlertIcon />
            <AlertTitle>بررسی قواعد شخصی پیش از تأیید</AlertTitle>
            <AlertDescription>
              <ul className="list-disc space-y-1 ps-4">
                {ruleAlerts.map((alert) => (
                  <li key={alert.key}>
                    <span className="font-medium">
                      [{alert.symbol}] {alert.title}:
                    </span>{" "}
                    {alert.message}
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <CardDescription>معامله برای ثبت</CardDescription>
              <CardTitle className="tabular-nums">{formatNumberFa(included.length)}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>ارزش کل خرید</CardDescription>
              <CardTitle className="tabular-nums">{formatToman(buyValue)}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>ارزش کل فروش</CardDescription>
              <CardTitle className="tabular-nums">{formatToman(sellValue)}</CardTitle>
            </CardHeader>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>معامله‌ها</CardTitle>
            <CardDescription>کارمزد و مالیات در لحظهٔ ثبت از جدول کارمزد محاسبه می‌شود مگر اینکه در تصویر کارگزاری خوانده شده باشد.</CardDescription>
          </CardHeader>
          <CardContent>
            <TradeProposalReview
              proposalId={item.id}
              editable={editable}
              sources={sourceOptions}
              holdersByInsCode={holdersByInsCode}
              trades={item.payload.trades.map((trade) => ({
                symbol: trade.symbol,
                status: trade.status,
                insCode: trade.insCode,
                name: trade.name,
                candidates: trade.candidates,
                side: trade.side,
                date: isoToJalali(trade.date),
                quantity: formatQuantityPlain(trade.quantity, trade.insCode),
                priceRial: trade.priceRial.toString(),
                strategyTags: trade.strategyTags.join("، "),
                allocations: trade.allocations.map((a) => ({
                  capitalSourceId: a.capitalSourceId,
                  sourceName: (a.capitalSourceId ? sourceNameById.get(a.capitalSourceId) : null) ?? a.sourceName,
                  value: a.quantity !== null ? formatQuantityPlain(a.quantity, trade.insCode) : "",
                })),
                note: trade.note,
                checkWarning: trade.checkWarning,
                excluded: trade.excluded,
              }))}
            />
          </CardContent>
        </Card>
      </>
    );
  }

  const { payload } = item;
  const included = payload.positions.filter((position) => !position.excluded);
  const totalCost = included.reduce((sum, position) => sum + position.costRial, 0n);

  return (
    <>
      {header}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardDescription>نماد برای ثبت</CardDescription>
            <CardTitle className="tabular-nums">{formatNumberFa(included.length)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>بهای تمام‌شده‌ی کل</CardDescription>
            <CardTitle className="tabular-nums">{formatToman(totalCost)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>ارزش طبق کارگزاری</CardDescription>
            <CardTitle className="tabular-nums">
              {payload.expectedTotalValueRial === null ? "—" : formatToman(payload.expectedTotalValueRial)}
            </CardTitle>
          </CardHeader>
          {payload.expectedTotalValueRial !== null && (
            <CardContent className="text-xs text-muted-foreground">بعد از ثبت، ارزش داشبورد باید نزدیک همین عدد باشد.</CardContent>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>دارایی‌ها</CardTitle>
          <CardDescription>
            {payload.source === "mofid_excel"
              ? "میانگین خرید با کارمزد و بدون تعدیل سود نقدی است؛ همان عددی که دفتر کل نگه می‌دارد."
              : "میانگین خرید از قیمت سربه‌سرِ تصویر ساخته شده است؛ اگر خروجی اکسل دارید، دقیق‌تر است."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProposalReview
            proposalId={item.id}
            editable={editable}
            date={isoToJalali(payload.date)}
            cash={payload.cashRial === null ? "" : payload.cashRial.toString()}
            positions={payload.positions.map((position) => ({
              symbol: position.symbol,
              description: position.description,
              status: position.status,
              insCode: position.insCode,
              name: position.name,
              candidates: position.candidates,
              quantity: formatQuantityFa(position.quantity, position.insCode),
              avgPrice: formatRial(position.avgPriceRial),
              cost: formatToman(position.costRial),
              checkWarning: position.checkWarning,
              excluded: position.excluded,
            }))}
          />
        </CardContent>
      </Card>

      {payload.entitlements.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GiftIcon className="size-4" /> در انتظار واریز
            </CardTitle>
            <CardDescription>
              این‌ها هنوز به حساب نیامده‌اند و در ارزش پرتفوی حساب نمی‌شوند. بعد از ثبت، کنار حساب دیده می‌شوند تا وقتی واریز شد تأییدش کنید.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-1 text-sm">
            {payload.entitlements.map((entry) => (
              <div key={`${entry.symbol}-${entry.kind}`}>
                {entry.kind === "bonus_shares" ? "سهام جایزه‌ی" : "حق تقدم"} {entry.symbol}: {formatNumberFa(entry.quantity)}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}
