"use client";

import { usePathname, useRouter } from "next/navigation";

import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

export function ScopeSelect({ value, options }: { value: string; options: { value: string; label: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();

  return (
    <NativeSelect
      aria-label="کدام دارایی‌ها"
      value={value}
      onChange={(event) => router.push(event.target.value === "all" ? pathname : `${pathname}?portfolio=${event.target.value}`)}
    >
      {options.map((option) => (
        <NativeSelectOption key={option.value} value={option.value}>
          {option.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}
