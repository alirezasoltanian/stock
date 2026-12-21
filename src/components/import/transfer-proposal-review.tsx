"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, XIcon } from "lucide-react";

import { decideProposalAction } from "@/app/(app)/import-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

export function TransferProposalReview({
  proposalId,
  editable,
  details,
}: {
  proposalId: string;
  editable: boolean;
  details: {
    kindLabel: string;
    fromAccount: string;
    toAccount: string | null;
    dateJalali: string;
    arrivalDateJalali: string | null;
    assetSummary: string;
    fromSource: string | null;
    toSource: string | null;
    allocations: string[];
    note: string;
  };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const decide = (decision: "approve" | "reject") =>
    startTransition(async () => {
      const result = await decideProposalAction({ proposalId, decision });
      if (!result.ok) return void toast.error(result.error);
      toast.success(decision === "approve" ? "انتقال ثبت شد." : "پیشنهاد رد شد.");
      router.refresh();
    });

  return (
    <div className="grid gap-6">
      <div className="grid gap-3 rounded-lg border p-4 text-sm sm:grid-cols-2">
        <div>
          <span className="text-muted-foreground">نوع انتقال: </span>
          <Badge variant="secondary">{details.kindLabel}</Badge>
        </div>
        <div>
          <span className="text-muted-foreground">تاریخ: </span>
          <span className="tabular-nums">{details.dateJalali}</span>
          {details.arrivalDateJalali && <span className="text-muted-foreground"> (واریز: {details.arrivalDateJalali})</span>}
        </div>
        <div>
          <span className="text-muted-foreground">حساب مبدأ: </span>
          <span className="font-medium">{details.fromAccount}</span>
        </div>
        {details.toAccount && (
          <div>
            <span className="text-muted-foreground">حساب مقصد: </span>
            <span className="font-medium">{details.toAccount}</span>
          </div>
        )}
        <div>
          <span className="text-muted-foreground">مقدار / دارایی: </span>
          <span className="font-medium tabular-nums">{details.assetSummary}</span>
        </div>
        {(details.fromSource || details.toSource) && (
          <div>
            <span className="text-muted-foreground">مسیر منابع: </span>
            <span>
              {details.fromSource ?? "تخصیص‌نیافته"} ← {details.toSource ?? "تخصیص‌نیافته"}
            </span>
          </div>
        )}
        {details.allocations.length > 0 && (
          <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">منابع سرمایه: </span>
            {details.allocations.map((label) => (
              <Badge key={label} variant="outline">
                {label}
              </Badge>
            ))}
          </div>
        )}
        {details.note && (
          <div className="sm:col-span-2">
            <span className="text-muted-foreground">یادداشت: </span>
            <span>{details.note}</span>
          </div>
        )}
      </div>

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={pending} onClick={() => decide("approve")}>
            <CheckIcon /> تأیید و ثبت انتقال
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => decide("reject")}>
            <XIcon /> رد
          </Button>
        </div>
      )}
    </div>
  );
}
