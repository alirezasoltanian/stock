import type { Metadata } from "next";
import { Suspense } from "react";

import { FundPoolsSection, FundPoolsSkeleton } from "@/components/capital/fund-pools-section";
import { SourcesOverviewSection, SourcesOverviewSkeleton } from "@/components/capital/sources-overview-section";

export const metadata: Metadata = { title: "منابع سرمایه و صندوق‌ها" };

export default function SourcesPage() {
  return (
    <div className="grid gap-8">
      <div>
        <h1 className="text-2xl font-bold">منابع سرمایه و صندوق‌ها</h1>
        <p className="text-sm text-muted-foreground">
          ردیابی مستقل پول‌های مختلف داخل یک یا چند کارگزاری (هم به‌صورت سهم‌به‌سهم و هم به‌صورت صندوق واحدی NAV)
        </p>
      </div>

      <Suspense fallback={<SourcesOverviewSkeleton />}>
        <SourcesOverviewSection />
      </Suspense>

      <Suspense fallback={<FundPoolsSkeleton />}>
        <FundPoolsSection />
      </Suspense>
    </div>
  );
}
