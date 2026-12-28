"use client";

import { useMemo, useState } from "react";
import { AlertTriangleIcon, PlusIcon, Trash2Icon, Undo2Icon } from "lucide-react";

import {
  recordCashAction,
  recordOpeningBalanceAction,
  recordTradeAction,
  reverseEntryAction,
} from "@/app/(app)/portfolio-actions";
import {
  AllocationSplitEditor,
  type AccountSourceOption,
  type AllocationDraftRow,
  type SymbolHolderOption,
} from "@/components/capital/account-capital-dialogs";
import { OptionSelect } from "@/components/option-select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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

import { InstrumentPicker, type PickedInstrument } from "./instrument-picker";
import { useAction } from "./use-action";
import { CAPITAL_CASH_DUST_THRESHOLD_RIAL } from "@/lib/capital/engine";
import { jalaliToIso, toLatinDigits } from "@/lib/dates";
import { formatToman } from "@/lib/format";
import { findTradeDuplicateMatches } from "@/lib/proposals/duplicate-match";
import { isCryptoInsCode, parseQuantity, tradeValueRial } from "@/lib/quantity";

function findSoleNamedCashSource(sources: AccountSourceOption[]) {
  const positive = sources.filter((s) => BigInt(s.cashRial) > 0n);
  const significant = positive.filter((s) => BigInt(s.cashRial) > CAPITAL_CASH_DUST_THRESHOLD_RIAL);
  const pool = significant.length > 0 ? significant : positive;
  if (pool.length === 1 && !pool[0].isUnallocated) return pool[0];
  return null;
}

const numberInput = { inputMode: "numeric" as const, dir: "ltr" as const, className: "text-left tabular-nums" };
const decimalInput = { inputMode: "decimal" as const, dir: "ltr" as const, className: "text-left tabular-nums" };

function DateField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>تاریخ</FieldLabel>
      <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} placeholder="۱۴۰۵/۰۸/۲۲" {...numberInput} />
    </Field>
  );
}

type Row = { key: number; instrument: PickedInstrument | null; quantity: string; avgPrice: string };

export function OpeningBalanceForm({ accountId, today }: { accountId: string; today: string }) {
  const [date, setDate] = useState(today);
  const [cash, setCash] = useState("");
  const [rows, setRows] = useState<Row[]>([{ key: 0, instrument: null, quantity: "", avgPrice: "" }]);
  const { pending, execute } = useAction();

  const update = (key: number, patch: Partial<Row>) => setRows((all) => all.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const filled = rows.filter((row) => row.instrument && row.quantity && row.avgPrice);

  return (
    <div className="grid gap-4">
      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        <DateField id="opening-date" value={date} onChange={setDate} />
        <Field>
          <FieldLabel htmlFor="opening-cash">مانده‌ی نقد (ریال)</FieldLabel>
          <Input id="opening-cash" value={cash} onChange={(event) => setCash(event.target.value)} placeholder="0" {...numberInput} />
        </Field>
      </FieldGroup>

      <div className="grid gap-2">
        <div className="hidden grid-cols-[2fr_1fr_1fr_auto] gap-2 text-xs text-muted-foreground sm:grid">
          <span>نماد</span>
          <span>تعداد</span>
          <span>میانگین قیمت خرید (ریال)</span>
          <span />
        </div>
        {rows.map((row) => (
          <div key={row.key} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
            <InstrumentPicker value={row.instrument} onChange={(instrument) => update(row.key, { instrument })} />
            <Input
              aria-label="تعداد"
              placeholder={isCryptoInsCode(row.instrument?.insCode) ? "مثلاً 0.005" : "تعداد"}
              value={row.quantity}
              onChange={(event) => update(row.key, { quantity: event.target.value })}
              {...(isCryptoInsCode(row.instrument?.insCode) ? decimalInput : numberInput)}
            />
            <Input
              aria-label="میانگین قیمت خرید"
              placeholder="میانگین قیمت"
              value={row.avgPrice}
              onChange={(event) => update(row.key, { avgPrice: event.target.value })}
              {...numberInput}
            />
            <Button variant="ghost" size="icon" aria-label="حذف ردیف" onClick={() => setRows((all) => all.filter((item) => item.key !== row.key))}>
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => setRows((all) => [...all, { key: Date.now(), instrument: null, quantity: "", avgPrice: "" }])}
        >
          <PlusIcon /> نماد دیگر
        </Button>
      </div>

      <p className="text-sm text-muted-foreground">
        میانگین قیمت را همان عددی بگذارید که کارگزاری نشان می‌دهد. اگر تاریخ گذشته باشد، قیمت‌های روزانه از همان تاریخ بارگذاری می‌شود.
      </p>
      <Button
        className="justify-self-start"
        disabled={pending || (!cash.trim() && filled.length === 0)}
        onClick={() =>
          execute(
            () =>
              recordOpeningBalanceAction({
                accountId,
                date,
                cashRial: cash.trim() || "0",
                positions: filled.map((row) => ({ insCode: row.instrument!.insCode, quantity: row.quantity, avgPriceRial: row.avgPrice })),
              }),
            { success: "تراز افتتاحیه ثبت شد." },
          )
        }
      >
        ثبت تراز افتتاحیه
      </Button>
    </div>
  );
}

export type ExistingTradeSummary = {
  id: string;
  side: "buy" | "sell";
  date: string;
  insCode: string;
  quantity: string;
  priceRial: string;
  note: string | null;
};

export function TradeDialog({
  accountId,
  today,
  sources = [],
  holdersByInsCode = {},
  existingTrades = [],
}: {
  accountId: string;
  today: string;
  sources?: AccountSourceOption[];
  holdersByInsCode?: Record<string, SymbolHolderOption[]>;
  existingTrades?: ExistingTradeSummary[];
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [instrument, setInstrument] = useState<PickedInstrument | null>(null);
  const [date, setDate] = useState(today);
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [fee, setFee] = useState("");
  const [tags, setTags] = useState("");
  const [note, setNote] = useState("");
  const [localSources, setLocalSources] = useState(sources);
  const [allocations, setAllocations] = useState<AllocationDraftRow[]>([]);
  const [settleDustChecked, setSettleDustChecked] = useState(false);
  const { pending, execute } = useAction();
  const soleCashSource = findSoleNamedCashSource(localSources);

  const liveCashAdjustment = useMemo(() => {
    if (side !== "buy" || !quantity.trim() || !price.trim()) return null;
    const cleanedPrice = toLatinDigits(price).replace(/[,،_\s]/g, "");
    if (!/^\d+$/.test(cleanedPrice)) return null;
    const priceRial = BigInt(cleanedPrice);
    if (priceRial <= 0n) return null;
    let qty: bigint;
    try {
      qty = parseQuantity(quantity, instrument?.insCode, 1n);
    } catch {
      return null;
    }
    const cleanedFee = toLatinDigits(fee).replace(/[,،_\s]/g, "");
    const feeRial = cleanedFee && /^\d+$/.test(cleanedFee) ? BigInt(cleanedFee) : 0n;

    const filledAllocs = allocations.filter((r) => r.capitalSourceId && r.value.trim());
    let targetSource: AccountSourceOption | null = null;
    let targetQty = qty;
    if (filledAllocs.length === 1) {
      targetSource = localSources.find((s) => !s.isUnallocated && s.sourceId === filledAllocs[0].capitalSourceId) ?? null;
      try {
        targetQty = parseQuantity(filledAllocs[0].value, instrument?.insCode, 1n);
      } catch {
        return null;
      }
      if (targetQty > qty) return null;
    } else if (filledAllocs.length === 0 && soleCashSource) {
      targetSource = soleCashSource;
    }
    if (!targetSource) return null;

    const estCost = tradeValueRial(targetQty, priceRial, instrument?.insCode) + feeRial;
    const sourceCash = BigInt(targetSource.cashRial);
    const unallocatedCash = BigInt(localSources.find((s) => s.isUnallocated)?.cashRial ?? "0");
    const diff = sourceCash - estCost;
    if (diff > 0n && diff <= CAPITAL_CASH_DUST_THRESHOLD_RIAL) {
      return {
        kind: "sweep_dust_to_unallocated" as const,
        sourceId: targetSource.sourceId,
        label: `بازگرداندن باقیماندهٔ «${targetSource.name}» (حدود ${formatToman(diff)}${feeRial === 0n ? " قبل از کارمزد" : ""}) به پول آزاد تا ماندهٔ منبع صفر شود`,
      };
    }
    if (diff < 0n && -diff <= CAPITAL_CASH_DUST_THRESHOLD_RIAL && unallocatedCash >= -diff) {
      return {
        kind: "top_up_from_unallocated" as const,
        sourceId: targetSource.sourceId,
        label: `تکمیل کسری «${targetSource.name}» (حدود ${formatToman(-diff)}${feeRial === 0n ? " بدون کارمزد" : ""}) از پول آزاد تا کل سهم یک‌جا روی این منبع ثبت شود`,
      };
    }
    if (diff === 0n && feeRial === 0n && unallocatedCash > 0n) {
      return {
        kind: "top_up_from_unallocated" as const,
        sourceId: targetSource.sourceId,
        label: `تکمیل کارمزد خرید «${targetSource.name}» از پول آزاد تا کل سهم یک‌جا روی این منبع ثبت شود`,
      };
    }
    return null;
  }, [allocations, fee, instrument, localSources, price, quantity, side, soleCashSource]);

  const pickedHolders = side === "sell" && instrument ? (holdersByInsCode[instrument.insCode] ?? []) : undefined;

  const liveDuplicateWarning = useMemo(() => {
    if (!instrument || !quantity.trim() || !price.trim() || existingTrades.length === 0) return null;
    const isoDate = jalaliToIso(date);
    if (!isoDate) return null;
    const cleanedPrice = toLatinDigits(price).replace(/[,،_\s]/g, "");
    if (!/^\d+$/.test(cleanedPrice)) return null;
    const priceRial = BigInt(cleanedPrice);
    if (priceRial <= 0n) return null;
    let qty: bigint;
    try {
      qty = parseQuantity(quantity, instrument.insCode, 1n);
    } catch {
      return null;
    }
    const ledger = existingTrades.map((entry) => ({
      ...entry,
      quantity: BigInt(entry.quantity),
      priceRial: BigInt(entry.priceRial),
    }));
    const matches = findTradeDuplicateMatches(
      [
        {
          index: 0,
          insCode: instrument.insCode,
          symbol: instrument.symbol,
          side,
          date: isoDate,
          quantity: qty,
          priceRial,
          note: note || null,
        },
      ],
      ledger,
    );
    return matches.get(0)?.message ?? null;
  }, [date, existingTrades, instrument, note, price, quantity, side]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <PlusIcon /> معامله
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>ثبت معامله</DialogTitle>
          <DialogDescription>معامله‌ای که در کارگزاری انجام داده‌اید.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <ToggleGroup aria-label="نوع معامله" value={[side]} onValueChange={(value) => value[0] && setSide(value[0] as "buy" | "sell")} variant="outline">
            <ToggleGroupItem value="buy">خرید</ToggleGroupItem>
            <ToggleGroupItem value="sell">فروش</ToggleGroupItem>
          </ToggleGroup>
          <Field>
            <FieldLabel>نماد</FieldLabel>
            <InstrumentPicker value={instrument} onChange={setInstrument} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <DateField id="trade-date" value={date} onChange={setDate} />
            <Field>
              <FieldLabel htmlFor="trade-qty">تعداد</FieldLabel>
              <Input
                id="trade-qty"
                value={quantity}
                placeholder={isCryptoInsCode(instrument?.insCode) ? "مثلاً 0.005" : undefined}
                onChange={(event) => setQuantity(event.target.value)}
                {...(isCryptoInsCode(instrument?.insCode) ? decimalInput : numberInput)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="trade-price">قیمت (ریال)</FieldLabel>
              <Input id="trade-price" value={price} onChange={(event) => setPrice(event.target.value)} {...numberInput} />
            </Field>
          </div>
          <AllocationSplitEditor
            mode="quantity"
            insCode={instrument?.insCode}
            totalValue={quantity}
            sources={localSources}
            symbolHolders={pickedHolders}
            rows={allocations}
            onChange={setAllocations}
            onSourceCreated={(created) => setLocalSources((all) => [...all, created])}
            hint={
              side === "sell"
                ? "اگر این سهم بین چند منبع سرمایه تقسیم شده، مشخص کنید فروش از کدام منبع (یا به چه تعدادی از هرکدام) باشد."
                : soleCashSource
                  ? `تنها منبع دارای نقد در این حساب «${soleCashSource.name}» (${formatToman(BigInt(soleCashSource.cashRial))}) است؛ اگر خالی بگذارید خودکار روی همین منبع ثبت می‌شود.`
                  : "می‌توانید کل خرید یا بخشی از آن را از یک یا چند منبع (مثلاً اجاره مغازه و حقوق) تأمین کنید."
            }
          />
          {liveCashAdjustment && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border bg-muted/30 p-3 text-xs">
              <Checkbox
                className="mt-0.5"
                checked={settleDustChecked}
                disabled={pending}
                onCheckedChange={(next) => setSettleDustChecked(next === true)}
              />
              <span className="leading-relaxed">{liveCashAdjustment.label}</span>
            </label>
          )}
          <Field>
            <FieldLabel htmlFor="trade-fee">کارمزد (ریال)</FieldLabel>
            <Input id="trade-fee" value={fee} onChange={(event) => setFee(event.target.value)} placeholder="خالی بگذارید تا از جدول کارمزد حساب شود" {...numberInput} />
            <FieldDescription>اگر عدد کارگزاری را دارید همان را بنویسید؛ مالیات فروش جدا حساب می‌شود.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="trade-tags">تگ استراتژی</FieldLabel>
            <Input id="trade-tags" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="مثلاً نوسان‌گیری، بلندمدت" />
          </Field>
          <Field>
            <FieldLabel htmlFor="trade-note">یادداشت</FieldLabel>
            <Textarea id="trade-note" value={note} onChange={(event) => setNote(event.target.value)} rows={2} />
          </Field>
          {liveDuplicateWarning && (
            <Alert variant="destructive">
              <AlertTriangleIcon />
              <AlertTitle>احتمال ثبت تکراری</AlertTitle>
              <AlertDescription>{liveDuplicateWarning}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
        <DialogFooter>
          <Button
            variant={liveDuplicateWarning ? "destructive" : "default"}
            disabled={pending || !instrument || !quantity || !price}
            onClick={() =>
              execute(
                () =>
                  recordTradeAction({
                    accountId,
                    side,
                    insCode: instrument!.insCode,
                    date,
                    quantity,
                    priceRial: price,
                    feeRial: fee,
                    strategyTags: tags.split(/[،,]/).map((tag) => tag.trim()).filter(Boolean),
                    allocations: allocations
                      .filter((r) => r.capitalSourceId && r.value.trim())
                      .map((r) => ({ capitalSourceId: r.capitalSourceId, quantity: r.value })),
                    cashAdjustment:
                      settleDustChecked && liveCashAdjustment
                        ? { sourceId: liveCashAdjustment.sourceId, kind: liveCashAdjustment.kind }
                        : undefined,
                    note: note || undefined,
                  }),
                {
                  success: side === "buy" ? "خرید ثبت شد." : "فروش ثبت شد.",
                  onDone: () => {
                    setQuantity("");
                    setPrice("");
                    setFee("");
                    setAllocations([]);
                    setSettleDustChecked(false);
                    setNote("");
                    setOpen(false);
                  },
                },
              )
            }
          >
            ثبت
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const cashKinds = [
  { value: "deposit", label: "واریز به حساب" },
  { value: "withdrawal", label: "برداشت از حساب" },
  { value: "dividend", label: "سود نقدی" },
] as const;

export function CashDialog({
  accountId,
  today,
  sources = [],
}: {
  accountId: string;
  today: string;
  sources?: AccountSourceOption[];
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<(typeof cashKinds)[number]["value"]>("deposit");
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [dividendInstrument, setDividendInstrument] = useState<PickedInstrument | null>(null);
  const [tags, setTags] = useState("");
  const [note, setNote] = useState("");
  const [localSources, setLocalSources] = useState(sources);
  const [allocations, setAllocations] = useState<AllocationDraftRow[]>([]);
  const { pending, execute } = useAction();
  const soleCashSource = findSoleNamedCashSource(localSources);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>نقد</DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>ثبت جابه‌جایی نقد</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="cash-kind">نوع</FieldLabel>
            <OptionSelect id="cash-kind" value={kind} onValueChange={setKind} options={[...cashKinds]} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField id="cash-date" value={date} onChange={setDate} />
            <Field>
              <FieldLabel htmlFor="cash-amount">مبلغ (ریال)</FieldLabel>
              <Input id="cash-amount" value={amount} onChange={(event) => setAmount(event.target.value)} {...numberInput} />
            </Field>
          </div>
          {kind === "dividend" && (
            <Field>
              <FieldLabel>نماد سود نقدی (اختیاری — برای تقسیم خودکار بین منابع)</FieldLabel>
              <InstrumentPicker value={dividendInstrument} onChange={setDividendInstrument} />
              <FieldDescription>اگر نماد را انتخاب کنید و تخصیص دستی نگذارید، سود نقدی خودکار به نسبت سهام هر منبع تقسیم می‌شود.</FieldDescription>
            </Field>
          )}
          <AllocationSplitEditor
            mode="amount"
            totalValue={amount}
            sources={localSources}
            rows={allocations}
            onChange={setAllocations}
            onSourceCreated={(created) => setLocalSources((all) => [...all, created])}
            hint={
              kind === "withdrawal"
                ? soleCashSource
                  ? `تنها منبع دارای نقد در این حساب «${soleCashSource.name}» (${formatToman(BigInt(soleCashSource.cashRial))}) است؛ اگر خالی بگذارید خودکار از همین منبع کم می‌شود.`
                  : "مشخص کنید این برداشت از نقد کدام منبع سرمایه است (ماندهٔ نقد هر منبع کنار نامش دیده می‌شود)."
                : "می‌توانید این واریز را به یک یا چند منبع ماندگار (مثلاً اجاره مغازه یا حقوق) وصل کنید."
            }
          />
          <Field>
            <FieldLabel htmlFor="cash-tags">تگ استراتژی (اختیاری)</FieldLabel>
            <Input id="cash-tags" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="مثلاً بلندمدت" />
          </Field>
          <Field>
            <FieldLabel htmlFor="cash-note">یادداشت</FieldLabel>
            <Input id="cash-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="مثلاً پول اجاره مغازه" />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button
            disabled={pending || !amount}
            onClick={() =>
              execute(
                () =>
                  recordCashAction({
                    accountId,
                    kind,
                    date,
                    amountRial: amount,
                    insCode: kind === "dividend" ? dividendInstrument?.insCode : undefined,
                    strategyTags: tags
                      .split(/[،,]/)
                      .map((tag) => tag.trim())
                      .filter(Boolean),
                    allocations: allocations
                      .filter((r) => r.capitalSourceId && r.value.trim())
                      .map((r) => ({ capitalSourceId: r.capitalSourceId, amountRial: r.value })),
                    note: note || undefined,
                  }),
                {
                  success: "ثبت شد.",
                  onDone: () => {
                    setAmount("");
                    setDividendInstrument(null);
                    setTags("");
                    setAllocations([]);
                    setNote("");
                    setOpen(false);
                  },
                },
              )
            }
          >
            ثبت
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReverseEntryButton({ entryId, description }: { entryId: string; description: string }) {
  const [open, setOpen] = useState(false);
  const { pending, execute } = useAction();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" title="برگرداندن این رویداد" />}>
        <Undo2Icon className="size-3.5" />
        برگرداندن
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>برگرداندن این رویداد؟</DialogTitle>
          <DialogDescription>
            {description}. رویداد پاک نمی‌شود؛ یک رویداد برگشت ثبت می‌شود که اثرش را خنثی می‌کند و در تاریخچه می‌ماند.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => execute(() => reverseEntryAction({ entryId }), { success: "برگشت ثبت شد.", onDone: () => setOpen(false) })}
          >
            برگرداندن
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
