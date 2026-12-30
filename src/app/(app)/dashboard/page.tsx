import type { Metadata } from "next";
import { Suspense } from "react";

import {
  DashboardComparisonSection,
  DashboardComparisonSkeleton,
  DashboardHoldingsSection,
  DashboardHoldingsSkeleton,
  DashboardOverviewSection,
  DashboardOverviewSkeleton,
  DashboardPerformanceSection,
  DashboardPerformanceSkeleton,
  DashboardScopeSelect,
  DashboardScopeSelectSkeleton,
  DashboardSince,
  DashboardSinceSkeleton,
} from "@/components/portfolio/dashboard-sections";
import { DashboardBody, DashboardShell } from "@/components/portfolio/dashboard-shell";

export const metadata: Metadata = { title: "داشبورد" };

function parsePortfolio(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export default function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  return (
    <DashboardShell>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">داشبورد</h1>
          <Suspense fallback={<DashboardSinceSkeleton />}>
            {searchParams.then((sp) => (
              <DashboardSince portfolioId={parsePortfolio(sp.portfolio)} />
            ))}
          </Suspense>
        </div>
        <div className="w-64">
          <Suspense fallback={<DashboardScopeSelectSkeleton />}>
            {searchParams.then((sp) => (
              <DashboardScopeSelect portfolioId={parsePortfolio(sp.portfolio)} />
            ))}
          </Suspense>
        </div>
      </div>

      <DashboardBody>
        <Suspense fallback={<DashboardOverviewSkeleton />}>
          {searchParams.then((sp) => {
            const portfolioId = parsePortfolio(sp.portfolio);
            return (
              <Suspense key={portfolioId ?? "all"} fallback={<DashboardOverviewSkeleton />}>
                <DashboardOverviewSection portfolioId={portfolioId} />
              </Suspense>
            );
          })}
        </Suspense>

        <Suspense fallback={<DashboardPerformanceSkeleton />}>
          {searchParams.then((sp) => {
            const portfolioId = parsePortfolio(sp.portfolio);
            return (
              <Suspense key={portfolioId ?? "all"} fallback={<DashboardPerformanceSkeleton />}>
                <DashboardPerformanceSection portfolioId={portfolioId} />
              </Suspense>
            );
          })}
        </Suspense>

        <Suspense fallback={<DashboardHoldingsSkeleton />}>
          {searchParams.then((sp) => {
            const portfolioId = parsePortfolio(sp.portfolio);
            return (
              <Suspense key={portfolioId ?? "all"} fallback={<DashboardHoldingsSkeleton />}>
                <DashboardHoldingsSection portfolioId={portfolioId} />
              </Suspense>
            );
          })}
        </Suspense>

        <Suspense fallback={<DashboardComparisonSkeleton />}>
          <DashboardComparisonSection />
        </Suspense>
      </DashboardBody>
    </DashboardShell>
  );
}
