import type { Metadata } from "next";
import { Suspense } from "react";

import { SourceDetailSection, SourceDetailSkeleton } from "@/components/capital/source-detail-section";

export const metadata: Metadata = { title: "جزئیات منبع سرمایه" };

export default function SourceDetailPage({ params }: PageProps<"/sources/[id]">) {
  return (
    <Suspense fallback={<SourceDetailSkeleton />}>
      {params.then(({ id }) => (
        <SourceDetailSection sourceId={decodeURIComponent(id)} />
      ))}
    </Suspense>
  );
}
