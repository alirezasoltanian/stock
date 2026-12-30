import type { Metadata } from "next";
import { Suspense } from "react";

import { ProposalDetailSection, ProposalDetailSkeleton } from "@/components/import/proposal-detail-section";

export const metadata: Metadata = { title: "بازبینی پیشنهاد" };

export default function ProposalPage({ params }: PageProps<"/proposals/[id]">) {
  return (
    <Suspense fallback={<ProposalDetailSkeleton />}>
      {params.then(({ id }) => (
        <ProposalDetailSection id={id} />
      ))}
    </Suspense>
  );
}
