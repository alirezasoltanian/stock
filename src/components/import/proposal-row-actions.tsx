"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { CheckIcon, ChevronLeftIcon, XIcon } from "lucide-react";

import { decideProposalAction } from "@/app/(app)/import-actions";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { toast } from "@/components/ui/toast";

const approveSuccessMessage = {
  cash_move: "جابه‌جایی نقد ثبت شد.",
  trade_import: "معامله ثبت شد.",
  opening_import: "تراز افتتاحیه ثبت شد.",
  transfer: "انتقال با موفقیت ثبت شد.",
} as const;

export function ProposalRowActions({
  proposalId,
  kind,
  status,
  canApprove,
  canQuickApprove,
}: {
  proposalId: string;
  kind: "opening_import" | "trade_import" | "cash_move" | "transfer";
  status: string;
  canApprove: boolean;
  canQuickApprove: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [activeDecision, setActiveDecision] = useState<"approve" | "reject" | null>(null);

  const decide = (decision: "approve" | "reject") => {
    setActiveDecision(decision);
    startTransition(async () => {
      try {
        const result = await decideProposalAction({ proposalId, decision });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(decision === "approve" ? approveSuccessMessage[kind] : "پیشنهاد رد شد.");
        router.refresh();
      } finally {
        setActiveDecision(null);
      }
    });
  };

  if (status !== "pending" || !canApprove) {
    return (
      <div className="flex items-center justify-end">
        <Link href={`/proposals/${proposalId}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          مشاهده
          <ChevronLeftIcon />
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {canQuickApprove ? (
        <>
          <Button size="sm" disabled={pending} onClick={() => decide("approve")}>
            <CheckIcon />
            {pending && activeDecision === "approve" ? "در حال ثبت…" : "تأیید"}
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => decide("reject")}>
            <XIcon />
            {pending && activeDecision === "reject" ? "در حال رد…" : "رد"}
          </Button>
          <Link href={`/proposals/${proposalId}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            بازبینی
          </Link>
        </>
      ) : (
        <>
          <Link href={`/proposals/${proposalId}`} className={buttonVariants({ variant: "default", size: "sm" })}>
            بازبینی و تأیید
            <ChevronLeftIcon />
          </Link>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => decide("reject")}>
            <XIcon />
            {pending && activeDecision === "reject" ? "در حال رد…" : "رد"}
          </Button>
        </>
      )}
    </div>
  );
}
