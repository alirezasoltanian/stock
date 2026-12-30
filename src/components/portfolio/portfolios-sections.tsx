import { eq } from "drizzle-orm";
import Link from "next/link";
import { cache } from "react";
import { WalletIcon } from "lucide-react";

import { NewAccountDialog, NewHolderDialog, PortfolioDialog } from "@/components/portfolio/account-dialogs";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ledgerEntry } from "@/db/schema";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { formatNumberFa } from "@/lib/format";
import { listAccounts, listBrokers, listHolders, listPortfolios } from "@/lib/portfolio/service";

const brokerAccountsColumns: DataTableColumn[] = [
  { id: "holder", label: "سهامدار" },
  { id: "broker", label: "کارگزاری" },
  { id: "portfolios", label: "پورتفولیوها" },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

const getPortfoliosData = cache(async () => {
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
  return { canWrite, holders, brokers, accounts, portfolios, withLedger, accountOptions };
});

export async function PortfoliosHeaderActions() {
  const { canWrite, holders, brokers } = await getPortfoliosData();
  if (!canWrite) return null;

  return (
    <div className="flex flex-wrap gap-2">
      <NewHolderDialog />
      <NewAccountDialog holders={holders} brokers={brokers.map((broker) => broker.name)} />
    </div>
  );
}

export async function PortfoliosContentSection() {
  const { canWrite, holders, brokers, accounts, portfolios, withLedger, accountOptions } = await getPortfoliosData();

  return (
    <div className="flex flex-col gap-6">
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
    </div>
  );
}

export function PortfoliosHeaderActionsSkeleton() {
  return (
    <div className="flex flex-wrap gap-2" aria-hidden="true">
      <Skeleton className="h-8 w-28 rounded-lg" />
      <Skeleton className="h-8 w-28 rounded-lg" />
    </div>
  );
}

export function PortfoliosContentSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <Card>
        <CardHeader>
          <CardTitle>حساب‌های کارگزاری</CardTitle>
          <CardDescription>هر حساب یعنی یک سهامدار نزد یک کارگزاری.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-9 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
        </CardContent>
      </Card>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    </div>
  );
}
