import { Skeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">داشبورد</h1>
      <output className="block text-sm text-muted-foreground">در حال بارگذاری پورتفولیو…</output>
      <div className="grid gap-3 sm:grid-cols-3" aria-hidden="true">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    </div>
  );
}
