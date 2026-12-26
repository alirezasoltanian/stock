"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { EyeIcon, EyeOffIcon, GitBranchIcon, ListChecksIcon, PlusIcon, Trash2Icon } from "lucide-react";

import {
  applySignalToBranchAction,
  deleteChannelPickAction,
  promoteChannelPicksAction,
  toggleChannelPickActiveAction,
} from "@/app/(app)/channels-actions";
import { OptionSelect } from "@/components/option-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { PickStance } from "@/lib/channels/picks-engine";

function parseSymbolInput(raw: string): string[] {
  return [...new Set(raw.split(/[,،\n\s]+/).map((s) => s.trim()).filter(Boolean))];
}

/** Compact dialog button on feed cards to convert an analysis/news post's mentioned symbols into a tracked watchlist. */
export function QuickPromoteWatchlistButton({ itemId, symbols }: { itemId: string; symbols: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<string[]>(symbols);
  const [extra, setExtra] = useState("");
  const [stance, setStance] = useState<PickStance>("bullish");

  const toggleSymbol = (sym: string, checked: boolean) => {
    setSelected((prev) => (checked ? [...new Set([...prev, sym])] : prev.filter((s) => s !== sym)));
  };

  const activeSelected = selected.filter((s) => symbols.includes(s));
  const finalSymbols = [...new Set([...activeSelected, ...parseSymbolInput(extra)])];

  const submit = () =>
    startTransition(async () => {
      if (finalSymbols.length === 0) return;
      const res = await promoteChannelPicksAction({ itemId, symbols: finalSymbols, stance });
      if (!res.ok) return void toast.error(res.error);
      toast.success(`${finalSymbols.length.toLocaleString("fa-IR")} نماد در واچ‌لیست پیگیری و امتیازدهی ثبت شد.`);
      setOpen(false);
      setExtra("");
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" />}>
        <ListChecksIcon /> پیگیری به‌عنوان واچ‌لیست
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>تبدیل به معرفی / واچ‌لیست قابل امتیازدهی</DialogTitle>
          <DialogDescription>
            نمادهای انتخاب‌شده به‌صورت یک سبد هم‌وزن از تاریخ انتشار پست پیگیری و نسبت به شاخص کل (TEDPIX) امتیازدهی می‌شوند.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4">
          <Field>
            <FieldLabel>جهت معرفی</FieldLabel>
            <ToggleGroup
              aria-label="جهت معرفی نمادها"
              value={[stance]}
              onValueChange={(v) => v[0] && setStance(v[0] as PickStance)}
              variant="outline"
            >
              <ToggleGroupItem value="bullish">معرفی مثبت (خرید/واچ‌لیست)</ToggleGroupItem>
              <ToggleGroupItem value="bearish">هشدار منفی (خروج/ریسک)</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          {symbols.length > 0 && (
            <Field>
              <FieldLabel>نمادهای شناسایی‌شده در پست</FieldLabel>
              <div className="flex flex-wrap gap-2 pt-1">
                {symbols.map((sym, idx) => {
                  const isChecked = selected.includes(sym);
                  const checkId = `quick-pick-${itemId}-${idx}`;
                  return (
                    <div key={sym} className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs">
                      <Checkbox id={checkId} checked={isChecked} onCheckedChange={(v) => toggleSymbol(sym, Boolean(v))} />
                      <label htmlFor={checkId} className="cursor-pointer">
                        {sym}
                      </label>
                    </div>
                  );
                })}
              </div>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor={`extra-picks-${itemId}`}>افزودن نمادهای دیگر (اختیاری)</FieldLabel>
            <Input
              id={`extra-picks-${itemId}`}
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              placeholder="مثلاً دالبر، اخابر، فملی"
            />
            <FieldDescription>نمادها را با ویرگول یا فاصله جدا کنید.</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button disabled={pending || finalSymbols.length === 0} onClick={submit}>
            ثبت {finalSymbols.length.toLocaleString("fa-IR")} نماد برای پیگیری
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Inline form on /channels/posts/[id] to promote mentioned or custom tickers into tracked watchlist picks. */
export function PostPicksPromoteForm({
  itemId,
  suggestedSymbols,
}: {
  itemId: string;
  suggestedSymbols: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<string[]>(suggestedSymbols);
  const [extra, setExtra] = useState("");
  const [stance, setStance] = useState<PickStance>("bullish");

  const toggleSymbol = (sym: string, checked: boolean) => {
    setSelected((prev) => (checked ? [...new Set([...prev, sym])] : prev.filter((s) => s !== sym)));
  };

  const activeSelected = selected.filter((s) => suggestedSymbols.includes(s));
  const finalSymbols = [...new Set([...activeSelected, ...parseSymbolInput(extra)])];

  const submit = () =>
    startTransition(async () => {
      if (finalSymbols.length === 0) return;
      const res = await promoteChannelPicksAction({ itemId, symbols: finalSymbols, stance });
      if (!res.ok) return void toast.error(res.error);
      toast.success(`${finalSymbols.length.toLocaleString("fa-IR")} نماد به فهرست پیگیری پست اضافه شد.`);
      setExtra("");
      setSelected([]);
      router.refresh();
    });

  return (
    <div className="grid gap-3 rounded-xl border bg-muted/30 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">افزودن / تبدیل نمادهای این پست به واچ‌لیست قابل پیگیری</span>
        <ToggleGroup
          aria-label="جهت معرفی"
          value={[stance]}
          onValueChange={(v) => v[0] && setStance(v[0] as PickStance)}
          variant="outline"
          size="sm"
        >
          <ToggleGroupItem value="bullish">معرفی مثبت</ToggleGroupItem>
          <ToggleGroupItem value="bearish">هشدار منفی</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {suggestedSymbols.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {suggestedSymbols.map((sym, idx) => {
            const isChecked = selected.includes(sym);
            const checkId = `post-pick-${itemId}-${idx}`;
            return (
              <div key={sym} className="flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-xs">
                <Checkbox id={checkId} checked={isChecked} onCheckedChange={(v) => toggleSymbol(sym, Boolean(v))} />
                <label htmlFor={checkId} className="cursor-pointer">
                  {sym}
                </label>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="نمادهای بیشتر برای پیگیری"
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          placeholder="نمادهای دیگر (مثلاً دالبر، اخابر، اسیاتک، فملی)..."
          className="h-8 flex-1 min-w-48 text-xs"
        />
        <Button type="button" size="sm" disabled={pending || finalSymbols.length === 0} onClick={submit}>
          <PlusIcon /> ثبت برای پیگیری ({finalSymbols.length.toLocaleString("fa-IR")})
        </Button>
      </div>
    </div>
  );
}

/** Row action controls for one tracked pick on /channels/posts/[id]: include/exclude from score, delete, or apply to shadow branch. */
export function PickRowControls({
  pickId,
  itemId,
  symbol,
  stance,
  active,
  baselinePriceRial,
  branches,
}: {
  pickId: string;
  itemId: string;
  symbol: string;
  stance: PickStance;
  active: boolean;
  baselinePriceRial: string | null;
  branches: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");

  const toggleActive = () =>
    startTransition(async () => {
      const res = await toggleChannelPickActiveAction({ pickId, itemId, active: !active });
      if (!res.ok) return void toast.error(res.error);
      toast.success(active ? `${symbol} از امتیازدهی کانال کنار گذاشته شد.` : `${symbol} دوباره در امتیازدهی لحاظ شد.`);
      router.refresh();
    });

  const remove = () =>
    startTransition(async () => {
      const res = await deleteChannelPickAction({ pickId, itemId });
      if (!res.ok) return void toast.error(res.error);
      toast.success(`${symbol} حذف شد.`);
      router.refresh();
    });

  const applyToBranch = () =>
    startTransition(async () => {
      if (!branchId) return;
      const res = await applySignalToBranchAction({
        branchId,
        channelItemId: itemId,
        side: stance === "bearish" ? "sell" : "buy",
        symbol,
        priceRial: baselinePriceRial ?? undefined,
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success(`${symbol} روی شاخهٔ آزمایشی ثبت شد.`);
      router.refresh();
    });

  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {branches.length > 0 && (
        <>
          {branches.length > 1 && (
            <OptionSelect
              aria-label={`انتخاب شاخه برای ${symbol}`}
              value={branchId}
              onValueChange={setBranchId}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
          )}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            title={`اعمال ${symbol} در شاخهٔ آزمایشی`}
            aria-label={`اعمال ${symbol} در شاخهٔ آزمایشی`}
            disabled={pending || !branchId}
            onClick={applyToBranch}
          >
            <GitBranchIcon className="size-3.5" />
          </Button>
        </>
      )}
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        title={active ? "کنار گذاشتن از امتیازدهی کانال" : "لحاظ دوباره در امتیازدهی کانال"}
        aria-label={active ? `کنار گذاشتن ${symbol} از امتیازدهی` : `لحاظ دوباره ${symbol} در امتیازدهی`}
        disabled={pending}
        onClick={toggleActive}
      >
        {active ? <EyeIcon className="size-3.5" /> : <EyeOffIcon className="size-3.5 text-muted-foreground" />}
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        title={`حذف ${symbol}`}
        aria-label={`حذف ${symbol}`}
        disabled={pending}
        onClick={remove}
      >
        <Trash2Icon className="size-3.5" />
      </Button>
    </div>
  );
}
