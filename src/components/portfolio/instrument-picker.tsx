"use client";

import { useEffect, useState } from "react";
import { CheckIcon, ChevronsUpDownIcon, LoaderIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type PickedInstrument = { insCode: string; symbol: string; name: string };

const marketLabel: Record<string, string> = { tse: "بورس", ifb: "فرابورس", ime: "بورس کالا" };

export function InstrumentPicker({
  value,
  onChange,
  className,
}: {
  value: PickedInstrument | null;
  onChange: (value: PickedInstrument) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<(PickedInstrument & { market: string })[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/instruments/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
        const body = await response.json();
        setResults(body.results ?? []);
        if (body.error) setError(body.error);
      } catch (cause) {
        if ((cause as Error).name !== "AbortError") setError("جستجو انجام نشد.");
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" aria-label="انتخاب نماد" className={cn("w-full justify-between font-normal", className)} />}>
        {value ? `${value.symbol} — ${value.name}` : <span className="text-muted-foreground">انتخاب نماد</span>}
        <ChevronsUpDownIcon className="opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="نماد یا نام شرکت…" value={query} onValueChange={setQuery} />
          <CommandList>
            {loading && (
              <div className="flex items-center justify-center gap-2 p-3 text-sm text-muted-foreground">
                <LoaderIcon className="size-4 animate-spin" /> در حال جستجو
              </div>
            )}
            {!loading && <CommandEmpty>{error ?? (query.trim().length < 2 ? "دست‌کم دو حرف بنویسید." : "نمادی پیدا نشد.")}</CommandEmpty>}
            <CommandGroup>
              {results.map((item) => (
                <CommandItem
                  key={item.insCode}
                  value={item.insCode}
                  onSelect={() => {
                    onChange({ insCode: item.insCode, symbol: item.symbol, name: item.name });
                    setOpen(false);
                  }}
                >
                  <CheckIcon className={cn("size-4", value?.insCode === item.insCode ? "opacity-100" : "opacity-0")} />
                  <span className="font-medium">{item.symbol}</span>
                  <span className="truncate text-muted-foreground">{item.name}</span>
                  <span className="ms-auto text-xs text-muted-foreground">{marketLabel[item.market]}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
