import type { Metadata } from "next";
import { BriefcaseBusinessIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { requireWorkspaceSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "داشبورد" };

const roleLabels: Record<string, string> = { owner: "مالک فضا", editor: "ویرایشگر", viewer: "بیننده" };

export default async function DashboardPage() {
  const { workspace } = await requireWorkspaceSession();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">داشبورد</h1>
          <p className="text-sm text-muted-foreground">{workspace.name}</p>
        </div>
        <Badge variant="secondary">{roleLabels[workspace.role] ?? workspace.role}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>هنوز حسابی ثبت نشده</CardTitle>
          <CardDescription>
            ثبت حساب کارگزاری و تراز افتتاحیه در فاز ۱ می‌آید. بعد از آن ارزش پورتفولیو، سود و زیان، و مقایسه با شاخص و
            تتر همین‌جا دیده می‌شود.
          </CardDescription>
        </CardHeader>
      </Card>

      <Empty className="border border-dashed">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BriefcaseBusinessIcon />
          </EmptyMedia>
          <EmptyTitle>پورتفولیویی برای نمایش نیست</EmptyTitle>
          <EmptyDescription>اولین حساب کارگزاری را که ثبت کنید، خلاصه‌اش اینجا می‌آید.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </>
  );
}
