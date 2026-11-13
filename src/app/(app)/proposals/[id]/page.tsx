import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangleIcon, GiftIcon } from "lucide-react";

import { ProposalReview } from "@/components/import/proposal-review";
import { proposalStatusLabels as statusLabels } from "@/components/import/status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { isoToJalali } from "@/lib/dates";
import { formatNumberFa, formatRial, formatToman } from "@/lib/format";
import { listAccounts } from "@/lib/portfolio/service";
import { getProposal } from "@/lib/proposals/service";

export const metadata: Metadata = { title: "بازبینی پیشنهاد" };

export default async function ProposalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, workspace } = await workspaceCtx({ proposal: ["read"] });
  const item = await getProposal(ctx, id).catch(() => null);
  if (!item) notFound();

  const { payload } = item;
  const account = (await listAccounts(ctx)).find((row) => row.id === payload.accountId);
  const expired = item.status === "pending" && item.expiresAt <= new Date();
  const status = expired ? "expired" : item.status;
  const editable = status === "pending" && roleCan(workspace.role, { proposal: ["approve"] });
  const included = payload.positions.filter((position) => !position.excluded);
  const totalCost = included.reduce((sum, position) => sum + position.costRial, 0n);

  return (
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
      {payload.warnings.length > 0 && (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>قبل از تأیید بخوانید</AlertTitle>
          <AlertDescription>
            <ul className="list-disc ps-4">
              {payload.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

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
              quantity: formatNumberFa(position.quantity),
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
