import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardCheckIcon } from "lucide-react";

import { proposalStatusLabels as statusLabels } from "@/components/import/status";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { formatJalali } from "@/lib/format";
import { tehranDate } from "@/lib/dates";
import { listProposals } from "@/lib/proposals/service";

export const metadata: Metadata = { title: "پیشنهادها" };


export default async function ProposalsPage() {
  const { ctx } = await workspaceCtx({ proposal: ["read"] });
  const proposals = await listProposals(ctx);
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
                </TableRow>
              </TableHeader>
              <TableBody>
                {proposals.map((item) => {
                  const status = item.status === "pending" && item.expiresAt <= now ? "expired" : item.status;
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <Link href={`/proposals/${item.id}`} className="font-medium underline-offset-4 hover:underline">
                          {item.title}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusLabels[status].variant}>{statusLabels[status].label}</Badge>
                      </TableCell>
                      <TableCell className="tabular-nums">{formatJalali(tehranDate(item.createdAt))}</TableCell>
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
