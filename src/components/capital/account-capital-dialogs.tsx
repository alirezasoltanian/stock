"use client";

import { useState } from "react";
import { ArrowLeftRightIcon, PlusIcon, TagsIcon, Trash2Icon } from "lucide-react";

import {
  createCapitalSourceAction,
  recordBrokerTransferAction,
  recordSourceReallocationAction,
  setEntryAllocationsAction,
} from "@/app/(app)/capital-actions";
import { OptionSelect } from "@/components/option-select";
import { InstrumentPicker, type PickedInstrument } from "@/components/portfolio/instrument-picker";
import { useAction } from "@/components/portfolio/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatToman } from "@/lib/format";
import { formatQuantityFa, formatQuantityPlain, isCryptoInsCode, parseQuantity } from "@/lib/quantity";

const numberInput = { inputMode: "numeric" as const, dir: "ltr" as const, className: "text-left tabular-nums" };
const decimalInput = { inputMode: "decimal" as const, dir: "ltr" as const, className: "text-left tabular-nums" };

function parseValue(raw: string, mode: "quantity" | "amount", insCode?: string | null) {
  if (mode === "quantity") {
    try {
      return parseQuantity(raw, insCode, 0n);
    } catch {
      return 0n;
    }
  }
  const ascii = raw.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[^\d]/g, "");
  return ascii ? BigInt(ascii) : 0n;
}

export type AccountSourceOption = {
  sourceId: string;
  name: string;
  isUnallocated: boolean;
  cashRial: string;
};

export type SymbolHolderOption = {
  sourceId: string;
  name: string;
  isUnallocated: boolean;
  quantity: string;
};

export type AllocationDraftRow = {
  key: number;
  capitalSourceId: string;
  value: string;
};

export function AllocationSplitEditor({
  mode,
  insCode,
  totalValue,
  sources,
  symbolHolders,
  rows,
  onChange,
  onSourceCreated,
  hint,
}: {
  mode: "quantity" | "amount";
  insCode?: string | null;
  totalValue: string;
  sources: AccountSourceOption[];
  symbolHolders?: SymbolHolderOption[];
  rows: AllocationDraftRow[];
  onChange: (rows: AllocationDraftRow[]) => void;
  onSourceCreated?: (source: AccountSourceOption) => void;
  hint?: string;
}) {
  const [newName, setNewName] = useState("");
  const [showNew, setShowNew] = useState(false);
  const { pending: creating, execute } = useAction();

  const namedSources = sources.filter((s) => !s.isUnallocated);
  const options = namedSources.map((s) => ({
    value: s.sourceId,
    label: `${s.name} (نقد: ${formatToman(BigInt(s.cashRial))})`,
  }));

  const isCrypto = mode === "quantity" && isCryptoInsCode(insCode);
  const totalBig = parseValue(totalValue, mode, insCode);
  const allocatedBig = rows.reduce((sum, r) => sum + (r.capitalSourceId ? parseValue(r.value, mode, insCode) : 0n), 0n);
  const remainingBig = totalBig > allocatedBig ? totalBig - allocatedBig : 0n;
  const remainingText = remainingBig > 0n ? (mode === "quantity" ? formatQuantityPlain(remainingBig, insCode) : remainingBig.toString()) : "";

  const addRow = (sourceId = namedSources[0]?.sourceId ?? "", value = remainingText) => {
    onChange([...rows, { key: Date.now() + Math.random(), capitalSourceId: sourceId, value }]);
  };

  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">تخصیص منبع سرمایه (اختیاری)</span>
        <div className="flex items-center gap-1.5">
          {namedSources.length > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={() => addRow()}>
              <PlusIcon /> {rows.length === 0 ? "انتخاب منبع" : "افزودن منبع دیگر"}
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowNew((v) => !v)}>
            + منبع جدید
          </Button>
        </div>
      </div>

      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}

      {symbolHolders && symbolHolders.length > 0 && (
        <div className="grid gap-1.5 rounded-md bg-muted/50 p-2 text-xs">
          <span className="font-medium">موجودی فعلی این نماد به تفکیک منبع:</span>
          <div className="flex flex-wrap gap-1.5">
            {symbolHolders.map((h) => (
              <Button
                key={h.sourceId}
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={h.isUnallocated}
                onClick={() => {
                  const holderQty = parseValue(h.quantity, "quantity", insCode);
                  const qtyToUse =
                    totalBig > 0n && totalBig < holderQty ? formatQuantityPlain(totalBig, insCode) : h.quantity;
                  const exists = rows.some((r) => r.capitalSourceId === h.sourceId);
                  if (exists) {
                    onChange(rows.map((r) => (r.capitalSourceId === h.sourceId ? { ...r, value: qtyToUse } : r)));
                  } else {
                    addRow(h.sourceId, qtyToUse);
                  }
                }}
              >
                {h.name}: {formatQuantityFa(parseValue(h.quantity, "quantity", insCode), insCode)} {isCrypto ? "واحد" : "سهم"}
              </Button>
            ))}
          </div>
        </div>
      )}

      {showNew && (
        <div className="flex items-center gap-2">
          <Input
            aria-label="نام منبع جدید"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="مثلاً اجاره مغازه، حقوق، خاله زهرا"
          />
          <Button
            type="button"
            size="sm"
            disabled={creating || !newName.trim()}
            onClick={() =>
              execute(() => createCapitalSourceAction({ name: newName, kind: "personal" }), {
                success: "منبع جدید ساخته شد.",
                onDone: (res) => {
                  if (res && "sourceId" in res && typeof res.sourceId === "string") {
                    const created: AccountSourceOption = {
                      sourceId: res.sourceId,
                      name: String(res.name),
                      isUnallocated: false,
                      cashRial: "0",
                    };
                    onSourceCreated?.(created);
                    addRow(created.sourceId, remainingText || totalValue);
                  }
                  setNewName("");
                  setShowNew(false);
                },
              })
            }
          >
            ثبت
          </Button>
        </div>
      )}

      {rows.map((row) => (
        <div key={row.key} className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
          <OptionSelect
            aria-label="منبع سرمایه"
            value={row.capitalSourceId}
            onValueChange={(val) => onChange(rows.map((r) => (r.key === row.key ? { ...r, capitalSourceId: val } : r)))}
            options={options}
          />
          <Input
            aria-label={mode === "quantity" ? "تعداد منبع" : "مبلغ ریالی منبع"}
            placeholder={mode === "quantity" ? (isCrypto ? "مثلاً 0.005" : "تعداد سهم") : "مبلغ (ریال)"}
            value={row.value}
            onChange={(e) => onChange(rows.map((r) => (r.key === row.key ? { ...r, value: e.target.value } : r)))}
            {...(isCrypto ? decimalInput : numberInput)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="حذف تخصیص"
            onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}

      {rows.length > 0 && totalBig > 0n && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
          <span>
            تخصیص‌داده‌شده: {mode === "quantity" ? `${formatQuantityFa(allocatedBig, insCode)} ${isCrypto ? "واحد" : "سهم"}` : formatToman(allocatedBig)}
          </span>
          {allocatedBig > totalBig ? (
            <span className="text-destructive">جمع تخصیص از مقدار کل بیشتر است!</span>
          ) : remainingBig > 0n ? (
            <span>
              باقیمانده (تخصیص‌نیافته): {mode === "quantity" ? `${formatQuantityFa(remainingBig, insCode)} ${isCrypto ? "واحد" : "سهم"}` : formatToman(remainingBig)}
            </span>
          ) : (
            <Badge variant="secondary">کامل تخصیص یافت</Badge>
          )}
        </div>
      )}
    </div>
  );
}

export function TransferDialog({
  accountId,
  today,
  otherAccounts,
  sources,
  holdersByInsCode,
}: {
  accountId: string;
  today: string;
  otherAccounts: { id: string; title: string }[];
  sources: AccountSourceOption[];
  holdersByInsCode: Record<string, SymbolHolderOption[]>;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"broker" | "source">(otherAccounts.length > 0 ? "broker" : "source");
  const [assetKind, setAssetKind] = useState<"cash" | "share">("cash");
  const [toAccountId, setToAccountId] = useState(otherAccounts[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [arrivalDate, setArrivalDate] = useState("");
  const [instrument, setInstrument] = useState<PickedInstrument | null>(null);
  const [quantity, setQuantity] = useState("");
  const [amount, setAmount] = useState("");
  const [fromSourceId, setFromSourceId] = useState("__unallocated__");
  const [toSourceId, setToSourceId] = useState(sources.find((s) => !s.isUnallocated)?.sourceId ?? "");
  const [allocations, setAllocations] = useState<AllocationDraftRow[]>([]);
  const [localSources, setLocalSources] = useState(sources);
  const [note, setNote] = useState("");
  const { pending, execute } = useAction();

  const allSourceOptions = [
    { value: "__unallocated__", label: "تخصیص‌نیافته (موجودی عمومی)" },
    ...localSources
      .filter((s) => !s.isUnallocated)
      .map((s) => ({ value: s.sourceId, label: `${s.name} (نقد: ${formatToman(BigInt(s.cashRial))})` })),
  ];

  const pickedHolders = instrument ? (holdersByInsCode[instrument.insCode] ?? []) : undefined;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <ArrowLeftRightIcon /> انتقال
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>انتقال دارایی یا تغییر منبع</DialogTitle>
          <DialogDescription>
            انتقال نقد یا سهم (تغییر کارگزار ناظر) به کارگزاری دیگر بدون سود/زیان ساختگی، یا تقسیم/انتقال بین منابع سرمایه در همین حساب.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup>
          <ToggleGroup
            aria-label="نوع انتقال"
            value={[tab]}
            onValueChange={(v) => v[0] && setTab(v[0] as "broker" | "source")}
            variant="outline"
          >
            <ToggleGroupItem value="broker" disabled={otherAccounts.length === 0}>
              به کارگزاری دیگر
            </ToggleGroupItem>
            <ToggleGroupItem value="source">بین منابع در همین حساب</ToggleGroupItem>
          </ToggleGroup>

          <ToggleGroup
            aria-label="نوع دارایی"
            value={[assetKind]}
            onValueChange={(v) => v[0] && setAssetKind(v[0] as "cash" | "share")}
            variant="outline"
          >
            <ToggleGroupItem value="cash">نقد</ToggleGroupItem>
            <ToggleGroupItem value="share">سهم (تغییر ناظر / تخصیص سهم)</ToggleGroupItem>
          </ToggleGroup>

          {tab === "broker" ? (
            <Field>
              <FieldLabel htmlFor="transfer-to-acc">حساب کارگزاری مقصد</FieldLabel>
              <OptionSelect
                id="transfer-to-acc"
                value={toAccountId}
                onValueChange={setToAccountId}
                options={otherAccounts.map((a) => ({ value: a.id, label: a.title }))}
              />
            </Field>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="realloc-from">از منبع</FieldLabel>
                <OptionSelect id="realloc-from" value={fromSourceId} onValueChange={setFromSourceId} options={allSourceOptions} />
              </Field>
              <Field>
                <FieldLabel htmlFor="realloc-to">به منبع</FieldLabel>
                <OptionSelect id="realloc-to" value={toSourceId} onValueChange={setToSourceId} options={allSourceOptions} />
              </Field>
            </div>
          )}

          {assetKind === "share" ? (
            <>
              <Field>
                <FieldLabel>نماد</FieldLabel>
                <InstrumentPicker value={instrument} onChange={setInstrument} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="transfer-date">تاریخ</FieldLabel>
                  <Input id="transfer-date" value={date} onChange={(e) => setDate(e.target.value)} {...numberInput} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="transfer-qty">{isCryptoInsCode(instrument?.insCode) ? "مقدار" : "تعداد سهم"}</FieldLabel>
                  <Input
                    id="transfer-qty"
                    value={quantity}
                    placeholder={isCryptoInsCode(instrument?.insCode) ? "مثلاً 0.005" : undefined}
                    onChange={(e) => setQuantity(e.target.value)}
                    {...(isCryptoInsCode(instrument?.insCode) ? decimalInput : numberInput)}
                  />
                </Field>
              </div>
            </>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="transfer-date-cash">تاریخ خروج</FieldLabel>
                <Input id="transfer-date-cash" value={date} onChange={(e) => setDate(e.target.value)} {...numberInput} />
              </Field>
              <Field>
                <FieldLabel htmlFor="transfer-amount">مبلغ (ریال)</FieldLabel>
                <Input id="transfer-amount" value={amount} onChange={(e) => setAmount(e.target.value)} {...numberInput} />
              </Field>
            </div>
          )}

          {tab === "broker" && (
            <>
              <Field>
                <FieldLabel htmlFor="transfer-arrival">تاریخ واریز به کارگزاری مقصد (اختیاری)</FieldLabel>
                <Input
                  id="transfer-arrival"
                  value={arrivalDate}
                  onChange={(e) => setArrivalDate(e.target.value)}
                  placeholder="اگر ۱ تا ۲ روز در مسیر بانکی بوده بنویسید"
                  {...numberInput}
                />
                <FieldDescription>خالی = همان روز خروج.</FieldDescription>
              </Field>
              <AllocationSplitEditor
                mode={assetKind === "share" ? "quantity" : "amount"}
                insCode={assetKind === "share" ? instrument?.insCode : null}
                totalValue={assetKind === "share" ? quantity : amount}
                sources={localSources}
                symbolHolders={assetKind === "share" ? pickedHolders : undefined}
                rows={allocations}
                onChange={setAllocations}
                onSourceCreated={(created) => setLocalSources((all) => [...all, created])}
                hint="اگر منبع این پول/سهم مشخص است انتخاب کنید تا دقیقاً با همان برچسب به کارگزاری مقصد منتقل شود."
              />
            </>
          )}

          <Field>
            <FieldLabel htmlFor="transfer-note">یادداشت (اختیاری)</FieldLabel>
            <Input
              id="transfer-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={tab === "broker" ? "مثلاً تغییر کارگزار ناظر به آگاه" : "مثلاً تفکیک سهم قدیمی برای اجاره مغازه"}
            />
          </Field>
        </FieldGroup>

        <DialogFooter>
          <Button
            disabled={
              pending ||
              (assetKind === "share" ? !instrument || !quantity : !amount) ||
              (tab === "broker" ? !toAccountId : fromSourceId === toSourceId)
            }
            onClick={() => {
              if (tab === "broker") {
                execute(
                  () =>
                    recordBrokerTransferAction({
                      fromAccountId: accountId,
                      toAccountId,
                      date,
                      arrivalDate: arrivalDate || undefined,
                      insCode: assetKind === "share" ? instrument!.insCode : undefined,
                      quantity: assetKind === "share" ? quantity : undefined,
                      amountRial: assetKind === "cash" ? amount : undefined,
                      allocations: allocations
                        .filter((r) => r.capitalSourceId && r.value.trim())
                        .map((r) =>
                          assetKind === "share"
                            ? { capitalSourceId: r.capitalSourceId, quantity: r.value }
                            : { capitalSourceId: r.capitalSourceId, amountRial: r.value },
                        ),
                      note: note || undefined,
                    }),
                  {
                    success: assetKind === "share" ? "انتقال سهم (تغییر کارگزار ناظر) ثبت شد." : "انتقال نقد بین کارگزاری‌ها ثبت شد.",
                    onDone: () => {
                      setQuantity("");
                      setAmount("");
                      setAllocations([]);
                      setNote("");
                      setOpen(false);
                    },
                  },
                );
              } else {
                execute(
                  () =>
                    recordSourceReallocationAction({
                      accountId,
                      date,
                      fromSourceId: fromSourceId === "__unallocated__" ? null : fromSourceId,
                      toSourceId: toSourceId === "__unallocated__" ? null : toSourceId,
                      insCode: assetKind === "share" ? instrument!.insCode : null,
                      quantity: assetKind === "share" ? quantity : undefined,
                      amountRial: assetKind === "cash" ? amount : undefined,
                      note: note || undefined,
                    }),
                  {
                    success: "انتقال بین منابع سرمایه ثبت شد.",
                    onDone: () => {
                      setQuantity("");
                      setAmount("");
                      setNote("");
                      setOpen(false);
                    },
                  },
                );
              }
            }}
          >
            ثبت انتقال
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AllocateEntryButton({
  entryId,
  accountId,
  mode,
  insCode,
  totalValue,
  description,
  sources,
  initialSlices,
}: {
  entryId: string;
  accountId: string;
  mode: "quantity" | "amount";
  insCode?: string | null;
  totalValue: string;
  description: string;
  sources: AccountSourceOption[];
  initialSlices: { sourceId: string; quantity: string | null; amountRial: string | null }[];
}) {
  const [open, setOpen] = useState(false);
  const [localSources, setLocalSources] = useState(sources);
  const [rows, setRows] = useState<AllocationDraftRow[]>(() =>
    initialSlices.map((s, idx) => ({
      key: idx + 1,
      capitalSourceId: s.sourceId,
      value: (mode === "quantity" ? s.quantity : s.amountRial) ?? "",
    })),
  );
  const { pending, execute } = useAction();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="تخصیص منبع سرمایه" title="تخصیص منبع سرمایه" />}>
        <TagsIcon />
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>تخصیص منبع سرمایه</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <AllocationSplitEditor
          mode={mode}
          insCode={insCode}
          totalValue={totalValue}
          sources={localSources}
          rows={rows}
          onChange={setRows}
          onSourceCreated={(created) => setLocalSources((all) => [...all, created])}
          hint="می‌توانید کل رویداد یا بخشی از آن را به یک یا چند منبع اختصاص دهید؛ حذف همهٔ ردیف‌ها آن را به حالت تخصیص‌نیافته برمی‌گرداند."
        />
        <DialogFooter>
          <Button
            disabled={pending}
            onClick={() =>
              execute(
                () =>
                  setEntryAllocationsAction({
                    ledgerEntryId: entryId,
                    accountId,
                    slices: rows
                      .filter((r) => r.capitalSourceId && r.value.trim())
                      .map((r) =>
                        mode === "quantity"
                          ? { capitalSourceId: r.capitalSourceId, quantity: r.value }
                          : { capitalSourceId: r.capitalSourceId, amountRial: r.value },
                      ),
                  }),
                {
                  success: "تخصیص منبع ذخیره شد.",
                  onDone: () => setOpen(false),
                },
              )
            }
          >
            ذخیره تخصیص
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
