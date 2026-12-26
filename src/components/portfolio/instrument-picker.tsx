"use client";

import { useEffect, useState } from "react";
import { LoaderIcon } from "lucide-react";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { cn } from "@/lib/utils";

export type PickedInstrument = { insCode: string; symbol: string; name: string };
type Result = PickedInstrument & { market: string };

const marketLabel: Record<string, string> = {
  tse: "بورس",
  ifb: "فرابورس",
  ime: "بورس کالا",
  irenex: "بورس انرژی",
  crypto: "رمزارز",
};
const labelOf = (item: PickedInstrument) => `${item.symbol} — ${item.name}`;

/** Searches TSETMC as you type; results come from the server, so the list is not filtered locally. */
export function InstrumentPicker({
  value,
  onChange,
  className,
}: {
  value: PickedInstrument | null;
  onChange: (value: PickedInstrument) => void;
  className?: string;
}) {
  const [query, setQuery] = useState(value ? labelOf(value) : "");
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const text = query.trim();
    // Selecting an item puts its label in the input; that is not a new search.
    if (text.length < 2 || (value && text === labelOf(value))) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/instruments/search?q=${encodeURIComponent(text)}`, { signal: controller.signal });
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
  }, [query, value]);

  return (
    <Combobox<Result>
      items={results.map((item) => ({ value: item, label: labelOf(item) }))}
      filter={false}
      value={value ? { ...value, market: "" } : null}
      onValueChange={(next) => next && onChange({ insCode: next.insCode, symbol: next.symbol, name: next.name })}
      query={query}
      onQueryChange={(next, details) => { if (!details.composing) setQuery(next); }}
      itemToLabel={labelOf}
      itemToValue={(item) => item.insCode}
      isItemEqualToValue={(a, b) => a.insCode === b.insCode}
    >
      <ComboboxInput placeholder="نماد، نام شرکت یا رمزارز (فولاد، عیار، BTC)…" aria-label="نماد" className={cn("w-full", className)} />
      <ComboboxContent>
        {loading && (
          <div className="flex items-center justify-center gap-2 p-3 text-sm text-muted-foreground">
            <LoaderIcon className="size-4 animate-spin" /> در حال جستجو
          </div>
        )}
        {!loading && (
          <ComboboxEmpty>{error ?? (query.trim().length < 2 ? "دست‌کم دو حرف بنویسید." : "نمادی پیدا نشد.")}</ComboboxEmpty>
        )}
        <ComboboxList>
          {results.map((item) => (
            <ComboboxItem key={item.insCode} value={item} label={labelOf(item)}>
              <span className="font-medium">{item.symbol}</span>
              <span className="truncate text-muted-foreground">{item.name}</span>
              <span className="ms-auto text-xs text-muted-foreground">{marketLabel[item.market]}</span>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
