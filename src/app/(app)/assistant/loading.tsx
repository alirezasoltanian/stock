import { Skeleton } from "@/components/ui/skeleton";

export default function AssistantLoading() {
  return (
    <div className="flex flex-col gap-6">
      <output className="sr-only">در حال بارگذاری دستیار…</output>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-8 w-32 rounded-lg" aria-hidden="true" />
      </div>
      <Skeleton className="h-48 rounded-xl" aria-hidden="true" />
      <Skeleton className="h-44 rounded-xl" aria-hidden="true" />
    </div>
  );
}
