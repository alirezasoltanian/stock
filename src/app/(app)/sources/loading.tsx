import { FundPoolsSkeleton } from "@/components/capital/fund-pools-section";
import { SourcesOverviewSkeleton } from "@/components/capital/sources-overview-section";
import { Skeleton } from "@/components/ui/skeleton";

export default function SourcesLoading() {
  return (
    <div className="grid gap-8">
      <Skeleton className="h-12 w-72 rounded-lg" />
      <SourcesOverviewSkeleton />
      <FundPoolsSkeleton />
    </div>
  );
}
