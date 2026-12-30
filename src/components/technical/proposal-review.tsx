"use client";
import { useActionState } from "react";
import { reviewWatchProposal } from "@/app/(app)/technical/actions";
import { Button } from "@/components/ui/button";
export function ProposalReview({ id }: { id: string }) {
  const [message, action, pending] = useActionState(reviewWatchProposal, "");
  return (
    <form action={action} className="flex gap-2">
      <input name="proposal" type="hidden" value={id} />
      <Button type="submit" disabled={pending} name="decision" value="approve">
        تأیید پیشنهاد پایش
      </Button>
      <Button type="submit" disabled={pending} variant="outline" name="decision" value="reject">
        رد پیشنهاد
      </Button>
      <output>{message}</output>
    </form>
  );
}
