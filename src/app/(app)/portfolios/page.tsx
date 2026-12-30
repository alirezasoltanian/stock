import type { Metadata } from "next";
import { Suspense } from "react";

import {
  PortfoliosContentSection,
  PortfoliosContentSkeleton,
  PortfoliosHeaderActions,
  PortfoliosHeaderActionsSkeleton,
} from "@/components/portfolio/portfolios-sections";

export const metadata: Metadata = { title: "پورتفولیوها" };

export default function PortfoliosPage() {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">پورتفولیوها</h1>
          <p className="text-sm text-muted-foreground">حساب‌های کارگزاری و دسته‌بندی‌شان</p>
        </div>
        <Suspense fallback={<PortfoliosHeaderActionsSkeleton />}>
          <PortfoliosHeaderActions />
        </Suspense>
      </div>

      <Suspense fallback={<PortfoliosContentSkeleton />}>
        <PortfoliosContentSection />
      </Suspense>
    </>
  );
}
