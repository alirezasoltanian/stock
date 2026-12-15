import { Skeleton } from "@/components/ui/skeleton";

export default function PortfoliosLoading() {
  return (
    <div className="flex flex-col gap-6">
      <output className="sr-only">در حال بارگذاری پورتفولیوها…</output>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-52" />
        </div>
        <div className="flex gap-2" aria-hidden="true">
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-32 rounded-lg" />
        </div>
      </div>
      <Skeleton className="h-52 rounded-xl" aria-hidden="true" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    </div>
  );
}
