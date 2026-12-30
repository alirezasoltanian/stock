import type { Metadata } from "next";
import { Suspense } from "react";

import { ProposalsListSection, ProposalsListSkeleton } from "@/components/import/proposals-list-section";

export const metadata: Metadata = { title: "پیشنهادها" };

export default function ProposalsPage() {
  return (
    <>
      <div>
        <h1 className="text-2xl font-bold">پیشنهادها</h1>
        <p className="text-sm text-muted-foreground">هر تغییری که از فایل، تصویر یا دستیار می‌آید، اول اینجا منتظر تأیید شماست.</p>
      </div>
      <Suspense fallback={<ProposalsListSkeleton />}>
        <ProposalsListSection />
      </Suspense>
    </>
  );
}
