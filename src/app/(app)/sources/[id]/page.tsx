import type { Metadata } from "next";
import { Suspense } from "react";

import { SourceDetailSection, SourceDetailSkeleton } from "@/components/capital/source-detail-section";

export const metadata: Metadata = { title: "جزئیات منبع سرمایه" };

async function ResolvedSourceDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SourceDetailSection sourceId={decodeURIComponent(id)} />;
}

export default function SourceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<SourceDetailSkeleton />}>
      <ResolvedSourceDetail params={params} />
    </Suspense>
  );
}
