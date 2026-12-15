import { Skeleton } from "@/components/ui/skeleton";

export default function ConversationLoading() {
  return (
    <div className="-m-4 flex h-[calc(100svh-3.5rem)] flex-col gap-4 p-4 md:-m-6 md:p-6">
      <output className="sr-only">در حال بارگذاری گفتگو…</output>
      <div className="flex flex-1 flex-col gap-3" aria-hidden="true">
        <Skeleton className="h-14 w-2/3 self-start rounded-xl" />
        <Skeleton className="h-20 w-3/4 self-end rounded-xl" />
        <Skeleton className="h-12 w-1/2 self-start rounded-xl" />
      </div>
      <Skeleton className="h-12 w-full rounded-xl" aria-hidden="true" />
    </div>
  );
}
