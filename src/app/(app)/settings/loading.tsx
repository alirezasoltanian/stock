import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">تنظیمات</h1>
      <output className="block text-sm text-muted-foreground">در حال بارگذاری اسکیل‌ها و کانکتورها…</output>
      <div className="grid gap-4" aria-hidden="true">
        <Skeleton className="h-44" />
        <Skeleton className="h-44" />
      </div>
    </div>
  );
}
