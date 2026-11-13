"use client";

import { usePathname, useRouter } from "next/navigation";

import { OptionSelect, type Option } from "@/components/option-select";

export function ScopeSelect({ value, options }: { value: string; options: Option<string>[] }) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <OptionSelect
      aria-label="کدام دارایی‌ها"
      value={value}
      options={options}
      onValueChange={(next) => router.push(next === "all" ? pathname : `${pathname}?portfolio=${next}`)}
    />
  );
}
