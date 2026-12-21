import { Skeleton } from "@/components/ui/skeleton";

export default function ChannelsLoading() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">کانال‌ها و شاخه‌های آزمایشی</h1>
      <output className="block text-sm text-muted-foreground">در حال بارگذاری فید کانال‌ها و شاخه‌ها…</output>
      <div className="grid gap-4" aria-hidden="true">
        <Skeleton className="h-32" />
        <Skeleton className="h-44" />
      </div>
    </div>
  );
}
