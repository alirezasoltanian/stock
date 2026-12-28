import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { WalletIcon } from "lucide-react";

import { NewAccountDialog, NewHolderDialog, PortfolioDialog } from "@/components/portfolio/account-dialogs";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { ledgerEntry } from "@/db/schema";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { formatNumberFa } from "@/lib/format";
import { listAccounts, listBrokers, listHolders, listPortfolios } from "@/lib/portfolio/service";

export const metadata: Metadata = { title: "پورتفولیوها" };

const brokerAccountsColumns: DataTableColumn[] = [
  { id: "holder", label: "سهامدار" },
  { id: "broker", label: "کارگزاری" },
  { id: "portfolios", label: "پورتفولیوها" },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

export default async function PortfoliosPage() {
  const { ctx, workspace } = await workspaceCtx();
  const canWrite = roleCan(workspace.role, { portfolio: ["write"] });
  const [holders, brokers, accounts, portfolios, ledgerAccounts] = await Promise.all([
    listHolders(ctx),
    listBrokers(ctx),
    listAccounts(ctx),
    listPortfolios(ctx),
    ctx.db.selectDistinct({ accountId: ledgerEntry.accountId }).from(ledgerEntry).where(eq(ledgerEntry.organizationId, ctx.organizationId)),
  ]);
  const withLedger = new Set(ledgerAccounts.map((row) => row.accountId));
  const accountTitle = (account: (typeof accounts)[number]) =>
    `${account.holderName} · ${account.brokerName}${account.label ? ` (${account.label})` : ""}`;
  const accountOptions = accounts.map((account) => ({ id: account.id, title: accountTitle(account) }));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">پورتفولیوها</h1>
          <p className="text-sm text-muted-foreground">حساب‌های کارگزاری و دسته‌بندی‌شان</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <NewHolderDialog />
            <NewAccountDialog holders={holders} brokers={brokers.map((broker) => broker.name)} />
          </div>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>حساب‌های کارگزاری</CardTitle>
          <CardDescription>هر حساب یعنی یک سهامدار نزد یک کارگزاری.</CardDescription>
        </CardHeader>
        <CardContent>
          {accounts.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <WalletIcon />
                </EmptyMedia>
                <EmptyTitle>هنوز حسابی نیست</EmptyTitle>
                <EmptyDescription>حساب کارگزاری خود را اضافه کنید تا بتوانید تراز افتتاحیه و معامله‌ها را ثبت کنید.</EmptyDescription>
              </EmptyHeader>
              {canWrite && (
                <EmptyContent>
                  <NewAccountDialog holders={holders} brokers={brokers.map((b) => b.name)} redirectToAccount />
                </EmptyContent>
              )}
            </Empty>
          ) : (
            <DataTable
              storageKey="portfolios-accounts"
              caption="حساب‌های کارگزاری"
              columns={brokerAccountsColumns}
              rows={accounts.map((account) => {
                const accountPortfolios = portfolios.filter((portfolio) => portfolio.accountIds.includes(account.id));
                return {
                  id: account.id,
                  cells: {
                    holder: (
                      <>
                        <Link href={`/accounts/${account.id}`} className="font-medium underline-offset-4 hover:underline">
                          {account.holderName}
                        </Link>
                        {account.label && <span className="text-xs text-muted-foreground"> · {account.label}</span>}
                      </>
                    ),
                    broker: account.brokerName,
                    portfolios: (
                      <div className="flex flex-wrap gap-1">
                        {accountPortfolios.map((portfolio) => (
                          <Badge key={portfolio.id} variant="secondary">
                            {portfolio.name}
                          </Badge>
                        ))}
                      </div>
                    ),
                    actions: withLedger.has(account.id) ? (
                      <Link href={`/accounts/${account.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                        مشاهده
                      </Link>
                    ) : (
                      <Link href={`/accounts/${account.id}`} className={buttonVariants({ size: "sm" })}>
                        ثبت تراز افتتاحیه
                      </Link>
                    ),
                  },
                  sortValues: {
                    holder: account.holderName,
                    broker: account.brokerName,
                    portfolios: accountPortfolios.map((p) => p.name).join("، "),
                  },
                };
              })}
            />
          )}
        </CardContent>
      </Card>

      <div
        className="flex items-center justify-between gap-3"
        data-portfolio-create={canWrite ? (accounts.length > 0 ? "available" : "no-accounts") : "read-only"}
      >
        <h2 className="text-lg font-semibold">پورتفولیوها</h2>
        {canWrite && accounts.length > 0 && <PortfolioDialog accounts={accountOptions} />}
      </div>
      {portfolios.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          پورتفولیو مجموعه‌ای از حساب‌هاست که با هم دیده می‌شوند، مثلاً «همه‌ی دارایی‌های من» یا «حساب‌های پدر».
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {portfolios.map((portfolio) => (
            <Card key={portfolio.id}>
              <CardHeader>
                <CardTitle>
                  <Link href={`/dashboard?portfolio=${portfolio.id}`} className="underline-offset-4 hover:underline">
                    {portfolio.name}
                  </Link>
                </CardTitle>
                <CardDescription>{formatNumberFa(portfolio.accountIds.length)} حساب</CardDescription>
                {canWrite && (
                  <CardAction>
                    <PortfolioDialog accounts={accountOptions} portfolio={portfolio} />
                  </CardAction>
                )}
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1">
                {accountOptions
                  .filter((account) => portfolio.accountIds.includes(account.id))
                  .map((account) => (
                    <Badge key={account.id} variant="outline">
                      {account.title}
                    </Badge>
                  ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
