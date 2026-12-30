"use client";

import { useOptimistic } from "react";
import { usePathname, useRouter } from "next/navigation";

import { OptionSelect, type Option } from "@/components/option-select";
import { useDashboardScopeTransition } from "@/components/portfolio/dashboard-shell";
import { Spinner } from "@/components/ui/spinner";
import { dashboardScopeLabel } from "@/lib/agent/app-actions";

export function ScopeSelect({ value, options }: { value: string; options: Option<string>[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isPending, startTransition } = useDashboardScopeTransition();
  const [optimisticValue, setOptimisticValue] = useOptimistic(value);

  function handleChange(next: string) {
    if (next === optimisticValue) return;
    const href = next === "all" ? pathname : `${pathname}?portfolio=${encodeURIComponent(next)}`;
    startTransition(() => {
      setOptimisticValue(next);
      router.push(href, { scroll: false });
    });
  }

  return (
    <div
      data-dashboard-scope={value}
      data-pending={isPending ? "" : undefined}
      aria-busy={isPending || undefined}
      className="relative"
    >
      <OptionSelect
        aria-label={dashboardScopeLabel}
        value={optimisticValue}
        options={options}
        onValueChange={handleChange}
      />
      {isPending && (
        <Spinner
          aria-label="در حال تغییر حساب…"
          className="pointer-events-none absolute end-7 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
      )}
    </div>
  );
}
