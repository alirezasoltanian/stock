"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CopyIcon, GitBranchIcon, GitMergeIcon, KeyRoundIcon, PlusIcon, ScissorsIcon, Trash2Icon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import {
  applySignalToBranchAction,
  deleteBranchAction,
  forkBranchAction,
  generateInboxBindCodeAction,
  mergeSignalToMainAction,
  pasteChannelSignalAction,
  unlinkInboxChannelAction,
  updateContextCursorAction,
} from "@/app/(app)/channels-actions";
import { OptionSelect } from "@/components/option-select";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ALLOCATION_MODE_LABELS, type BranchAllocationMode } from "@/lib/channels/engine";
import type { ContextMode } from "@/lib/channels/service";

const numberInput = { inputMode: "numeric" as const, dir: "ltr" as const, className: "text-left tabular-nums" };

const allocationOptions = (Object.entries(ALLOCATION_MODE_LABELS) as [BranchAllocationMode, string][]).map(([value, label]) => ({
  value,
  label,
}));

export function InboxBindBar({
  channels,
  editable,
}: {
  channels: { id: string; title: string; baleChatId: string; platform: "bale" | "telegram" }[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [code, setCode] = useState<string | null>(null);

  const issue = () =>
    startTransition(async () => {
      const res = await generateInboxBindCodeAction();
      if (!res.ok) return void toast.error(res.error);
      setCode(res.code ?? null);
      toast.success("کد اتصال کانال ساخته شد (۱۰ دقیقه اعتبار).");
    });

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(`/bind ${code}`);
      toast.success("دستور /bind کپی شد.");
    } catch {
      toast.error("کپی انجام نشد.");
    }
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {channels.length === 0 ? (
            <Badge variant="outline">اینباکس متصل نیست</Badge>
          ) : (
            channels.map((ch) => (
              <div key={ch.id} className="flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
                <Badge variant={ch.platform === "telegram" ? "default" : "outline"}>
                  {ch.platform === "telegram" ? "تلگرام" : "بله"}
                </Badge>
                <Badge variant="secondary">{ch.title}</Badge>
                {editable && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`قطع اتصال کانال ${ch.title}`}
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const res = await unlinkInboxChannelAction({ id: ch.id });
                        if (!res.ok) toast.error(res.error);
                        router.refresh();
                      })
                    }
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                )}
              </div>
            ))
          )}
        </div>
        {editable && (
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={issue}>
            <KeyRoundIcon /> ساخت کد اتصال اینباکس (تلگرام / بله)
          </Button>
        )}
      </div>

      {code && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              در <strong>تلگرام</strong> بات را ادمین کانال خصوصی کنید (یا مستقیم در پی‌وی بات) و دستور زیر را بفرستید. برای مسیر پشتیبان در <strong>بله</strong>، بات را مدیر یک <strong>گروه خصوصی</strong> کنید و همین دستور را آنجا بفرستید:
            </p>
            <code className="font-mono text-base font-semibold" dir="ltr">
              /bind {code}
            </code>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
            <CopyIcon /> کپی دستور
          </Button>
        </div>
      )}
    </div>
  );
}

export function ContextCursorBar({
  mode,
  windowDays,
  focusFilter,
}: {
  mode: ContextMode;
  windowDays: number;
  focusFilter: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [focus, setFocus] = useState(focusFilter ?? "");

  const apply = (patch: Parameters<typeof updateContextCursorAction>[0], message: string) =>
    startTransition(async () => {
      const res = await updateContextCursorAction(patch);
      if (!res.ok) return void toast.error(res.error);
      toast.success(message);
      router.refresh();
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant={mode === "today" ? "default" : "outline"}
        disabled={pending}
        onClick={() => apply({ mode: "today" }, "کانتکست روی «فقط پیام‌های امروز» قرار گرفت.")}
      >
        فقط امروز (/today)
      </Button>
      <Button
        type="button"
        size="sm"
        variant={mode === "since" ? "default" : "outline"}
        disabled={pending}
        onClick={() => apply({ cutNow: true }, "خط برش همین لحظه گذاشته شد.")}
      >
        <ScissorsIcon /> خط برش الان (/cut)
      </Button>
      <Button
        type="button"
        size="sm"
        variant={mode === "window" && windowDays === 3 ? "default" : "outline"}
        disabled={pending}
        onClick={() => apply({ mode: "window", windowDays: 3 }, "بازه روی ۳ روز اخیر تنظیم شد.")}
      >
        ۳ روز اخیر
      </Button>
      <Button
        type="button"
        size="sm"
        variant={mode === "all" ? "default" : "outline"}
        disabled={pending}
        onClick={() => apply({ mode: "all" }, "همهٔ پیام‌های اخیر فعال شدند.")}
      >
        همه
      </Button>
      <form
        className="ms-auto flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          apply({ focusFilter: focus.trim() || null }, focus.trim() ? `تمرکز روی «${focus.trim()}» تنظیم شد.` : "فیلتر تمرکز برداشته شد.");
        }}
      >
        <Input
          aria-label="تمرکز روی نماد یا کانال"
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
          placeholder="تمرکز روی نماد یا کانال…"
          className="h-8 w-44 text-xs"
        />
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          اعمال
        </Button>
      </form>
    </div>
  );
}

export function PasteSignalDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [sourceName, setSourceName] = useState("");
  const [kind, setKind] = useState<"signal_buy" | "signal_sell" | "analysis" | "news">("signal_buy");
  const [symbol, setSymbol] = useState("");
  const [summary, setSummary] = useState("");
  const [entryPrice, setEntryPrice] = useState("");
  const [targetPrice, setTargetPrice] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [trackAsWatchlist, setTrackAsWatchlist] = useState(false);

  const submit = () =>
    startTransition(async () => {
      const res = await pasteChannelSignalAction({
        sourceName,
        kind,
        symbol,
        summary,
        entryPriceRial: entryPrice,
        targetPriceRial: targetPrice,
        stopLossRial: stopLoss,
        trackAsWatchlist: kind === "analysis" || kind === "news" ? trackAsWatchlist : false,
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success("پیام کانال ثبت شد.");
      setOpen(false);
      setSymbol("");
      setSummary("");
      setTrackAsWatchlist(false);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <PlusIcon /> ثبت پیام / کپی از تلگرام
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>ثبت سیگنال یا پیام کانال</DialogTitle>
          <DialogDescription>برای پیام‌هایی که از تلگرام کپی کرده‌اید یا می‌خواهید مستقیم در کارنامهٔ یک کانال ثبت کنید.</DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4">
          <ToggleGroup
            aria-label="نوع پیام کانال"
            value={[kind]}
            onValueChange={(v) => v[0] && setKind(v[0] as typeof kind)}
            variant="outline"
          >
            <ToggleGroupItem value="signal_buy">سیگنال خرید</ToggleGroupItem>
            <ToggleGroupItem value="signal_sell">سیگنال فروش</ToggleGroupItem>
            <ToggleGroupItem value="analysis">تحلیل</ToggleGroupItem>
            <ToggleGroupItem value="news">خبر</ToggleGroupItem>
          </ToggleGroup>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="sig-source">نام کانال یا تحلیلگر</FieldLabel>
              <Input id="sig-source" value={sourceName} onChange={(e) => setSourceName(e.target.value)} placeholder="مثلاً @TseSignals" />
            </Field>
            <Field>
              <FieldLabel htmlFor="sig-symbol">نماد (یا لیست نمادها با ویرگول)</FieldLabel>
              <Input id="sig-symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="فولاد یا دالبر، اخابر، فملی" />
            </Field>
          </div>
          {(kind === "analysis" || kind === "news") && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox id="sig-track-watchlist" checked={trackAsWatchlist} onCheckedChange={(v) => setTrackAsWatchlist(Boolean(v))} />
              <label htmlFor="sig-track-watchlist" className="cursor-pointer">
                پیگیری و امتیازدهی به‌عنوان واچ‌لیست / معرفی مثبت در کارنامهٔ کانال
              </label>
            </div>
          )}
          <Field>
            <FieldLabel htmlFor="sig-summary">خلاصهٔ تحلیل یا سیگنال</FieldLabel>
            <Textarea id="sig-summary" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="sig-entry">قیمت ورود (ریال)</FieldLabel>
              <Input id="sig-entry" value={entryPrice} onChange={(e) => setEntryPrice(e.target.value)} {...numberInput} />
            </Field>
            <Field>
              <FieldLabel htmlFor="sig-target">تارگت (ریال)</FieldLabel>
              <Input id="sig-target" value={targetPrice} onChange={(e) => setTargetPrice(e.target.value)} {...numberInput} />
            </Field>
            <Field>
              <FieldLabel htmlFor="sig-stop">حد ضرر (ریال)</FieldLabel>
              <Input id="sig-stop" value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} {...numberInput} />
            </Field>
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button disabled={pending || !symbol.trim() || summary.trim().length < 3} onClick={submit}>
            ثبت
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ForkBranchDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [allocationMode, setAllocationMode] = useState<BranchAllocationMode>("percent_of_equity");
  const [allocationValue, setAllocationValue] = useState("10");
  const [customCash, setCustomCash] = useState("");

  const submit = () =>
    startTransition(async () => {
      const res = await forkBranchAction({
        name,
        description,
        allocationMode,
        allocationValue,
        customVirtualCashRial: customCash,
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success(`شاخهٔ «${name}» ساخته شد.`);
      setOpen(false);
      setName("");
      setDescription("");
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <GitBranchIcon /> ساخت شاخهٔ جدید (Fork از main)
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>ساخت شاخهٔ آزمایشی (What-If Branch)</DialogTitle>
          <DialogDescription>
            یک شاخهٔ جدا از سبد اصلی (`main`) یا با بودجهٔ مجازی مستقل می‌سازد تا عملکرد دنبال کردن یک کانال یا استراتژی را بدون ریسک واقعی بسنجید.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4">
          <Field>
            <FieldLabel htmlFor="br-name">نام شاخه</FieldLabel>
            <Input id="br-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً branch-تحلیلگر-الف" />
          </Field>
          <Field>
            <FieldLabel>روش تخصیص حجم مجازی (وقتی سیگنال حجم نگفته)</FieldLabel>
            <OptionSelect
              aria-label="روش تخصیص شاخه"
              value={allocationMode}
              onValueChange={(v) => {
                const mode = v as BranchAllocationMode;
                setAllocationMode(mode);
                setAllocationValue(mode === "fixed_amount" ? "100000000" : mode === "risk_based" ? "2" : "10");
              }}
              options={allocationOptions}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="br-alloc">
              {allocationMode === "fixed_amount" ? "مبلغ ثابت هر خرید (ریال)" : allocationMode === "risk_based" ? "درصد ریسک سرمایه (مثلاً 2)" : "درصد از ارزش شاخه (مثلاً 10)"}
            </FieldLabel>
            <Input id="br-alloc" value={allocationValue} onChange={(e) => setAllocationValue(e.target.value)} {...numberInput} />
          </Field>
          <Field>
            <FieldLabel htmlFor="br-cash">بودجهٔ مجازی جداگانه به ریال (اختیاری)</FieldLabel>
            <Input id="br-cash" value={customCash} onChange={(e) => setCustomCash(e.target.value)} placeholder="خالی = کپی دقیق سبد فعلی main" {...numberInput} />
            <FieldDescription>اگر خالی بگذارید، شاخه دقیقاً از روی دارایی و نقدِ همین لحظهٔ `main` منشعب (Fork) می‌شود.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="br-desc">توضیح (اختیاری)</FieldLabel>
            <Input id="br-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button disabled={pending || name.trim().length < 2} onClick={submit}>
            ساخت شاخه
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteBranchButton({ branchId, name }: { branchId: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={`حذف شاخه ${name}`}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await deleteBranchAction({ branchId });
          if (!res.ok) toast.error(res.error);
          router.refresh();
        })
      }
    >
      <Trash2Icon />
    </Button>
  );
}

export function SignalActionControls({
  itemId,
  symbol,
  side,
  entryPriceRial,
  branches,
  accounts,
}: {
  itemId: string;
  symbol: string;
  side: "buy" | "sell";
  entryPriceRial: string | null;
  branches: { id: string; name: string }[];
  accounts: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState(entryPriceRial ?? "");

  const applyToBranch = () =>
    startTransition(async () => {
      if (!branchId) return;
      const res = await applySignalToBranchAction({ branchId, channelItemId: itemId, side, symbol, priceRial: entryPriceRial ?? undefined });
      if (!res.ok) return void toast.error(res.error);
      toast.success("روی شاخهٔ آزمایشی ثبت شد.");
      router.refresh();
    });

  const mergeToMain = () =>
    startTransition(async () => {
      if (!accountId) return;
      const res = await mergeSignalToMainAction({ accountId, channelItemId: itemId, side, symbol, quantity: qty, priceRial: price });
      if (!res.ok) return void toast.error(res.error);
      setMergeOpen(false);
      if (res.proposalId) router.push(`/proposals/${res.proposalId}`);
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {branches.length > 0 && (
        <div className="flex items-center gap-1">
          <OptionSelect
            aria-label={`انتخاب شاخه برای ${symbol}`}
            value={branchId}
            onValueChange={setBranchId}
            options={branches.map((b) => ({ value: b.id, label: b.name }))}
          />
          <Button type="button" size="sm" variant="outline" disabled={pending || !branchId} onClick={applyToBranch}>
            <GitBranchIcon /> اعمال در شاخه
          </Button>
        </div>
      )}

      {accounts.length > 0 && (
        <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
          <DialogTrigger render={<Button type="button" size="sm" />}>
            <GitMergeIcon /> تأیید و ادغام در main
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                ادغام سیگنال {side === "buy" ? "خرید" : "فروش"} {symbol} در سبد اصلی (main)
              </DialogTitle>
              <DialogDescription>قیمت و حجم واقعی اجرای خودت را وارد کن تا یک «پیشنهاد معامله» برای تأیید نهایی ساخته شود.</DialogDescription>
            </DialogHeader>
            <FieldGroup className="grid gap-4">
              <Field>
                <FieldLabel>حساب کارگزاری مقصد</FieldLabel>
                <OptionSelect
                  aria-label="حساب مقصد"
                  value={accountId}
                  onValueChange={setAccountId}
                  options={accounts.map((a) => ({ value: a.id, label: a.label }))}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`merge-qty-${itemId}`}>حجم واقعی (تعداد سهم)</FieldLabel>
                  <Input id={`merge-qty-${itemId}`} value={qty} onChange={(e) => setQty(e.target.value)} {...numberInput} />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`merge-price-${itemId}`}>قیمت واقعی (ریال)</FieldLabel>
                  <Input id={`merge-price-${itemId}`} value={price} onChange={(e) => setPrice(e.target.value)} {...numberInput} />
                </Field>
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button disabled={pending || !accountId || !qty || !price} onClick={mergeToMain}>
                ساخت پیشنهاد برای main
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
