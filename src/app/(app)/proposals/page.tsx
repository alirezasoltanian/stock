import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangleIcon, ClipboardCheckIcon } from "lucide-react";

import { ProposalRowActions } from "@/components/import/proposal-row-actions";
import { proposalStatusLabels as statusLabels } from "@/components/import/status";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { tehranDate } from "@/lib/dates";
import { formatJalali } from "@/lib/format";
import { listAccounts } from "@/lib/portfolio/service";
import { listProposalSummaries } from "@/lib/proposals/service";

export const metadata: Metadata = { title: "پیشنهادها" };

export default async function ProposalsPage() {
  const { ctx, workspace } = await workspaceCtx({ proposal: ["read"] });
  const [proposals, accounts] = await Promise.all([listProposalSummaries(ctx), listAccounts(ctx)]);
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const canApprove = roleCan(workspace.role, { proposal: ["approve"] });
  const now = new Date();

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold">پیشنهادها</h1>
        <p className="text-sm text-muted-foreground">هر تغییری که از فایل، تصویر یا دستیار می‌آید، اول اینجا منتظر تأیید شماست.</p>
      </div>
      {proposals.length === 0 ? (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ClipboardCheckIcon />
            </EmptyMedia>
            <EmptyTitle>پیشنهادی نیست</EmptyTitle>
            <EmptyDescription>از صفحه‌ی یک حساب، خروجی اکسل یا اسکرین‌شات پرتفوی را بفرستید.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Card>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>پیشنهاد</TableHead>
                  <TableHead>وضعیت</TableHead>
                  <TableHead>ساخته‌شده</TableHead>
                  <TableHead className="text-end">اقدامات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {proposals.map((item) => {
                  const status = item.status === "pending" && item.expiresAt <= now ? "expired" : item.status;
                  const account = item.accountId ? accountById.get(item.accountId) : null;
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <Link
                            href={`/proposals/${item.id}`}
                            className="font-medium underline-offset-4 hover:text-primary hover:underline"
                          >
                            {item.title}
                          </Link>
                          {account && (
                            <span className="text-xs text-muted-foreground">
                              {account.holderName} · {account.brokerName}
                            </span>
                          )}
                          {status === "pending" && item.reviewHint && (
                            <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                              <AlertTriangleIcon className="size-3 shrink-0" />
                              {item.reviewHint}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusLabels[status].variant}>{statusLabels[status].label}</Badge>
                      </TableCell>
                      <TableCell className="tabular-nums">{formatJalali(tehranDate(item.createdAt))}</TableCell>
                      <TableCell className="text-end">
                        <ProposalRowActions
                          proposalId={item.id}
                          kind={item.kind}
                          status={status}
                          canApprove={canApprove}
                          canQuickApprove={item.canQuickApprove}
                        />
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
