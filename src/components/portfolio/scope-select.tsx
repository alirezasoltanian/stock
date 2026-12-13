"use client";

import { usePathname, useRouter } from "next/navigation";

import { OptionSelect, type Option } from "@/components/option-select";

import { dashboardScopeLabel } from "@/lib/agent/app-actions";

export function ScopeSelect({ value, options }: { value: string; options: Option<string>[] }) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <div data-dashboard-scope={value}>
      <OptionSelect
        aria-label={dashboardScopeLabel}
        value={value}
        options={options}
        onValueChange={(next) => router.push(next === "all" ? pathname : `${pathname}?portfolio=${next}`)}
      />
    </div>
  );
}
