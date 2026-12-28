"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangleIcon, CheckIcon, CopyXIcon, XIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import { decideProposalAction, editTradeImportAction, type ActionResult } from "@/app/(app)/import-actions";
import type { AccountSourceOption, SymbolHolderOption } from "@/components/capital/account-capital-dialogs";
import { OptionSelect } from "@/components/option-select";
import { InstrumentPicker } from "@/components/portfolio/instrument-picker";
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
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNumberFa } from "@/lib/format";
import { isCryptoInsCode } from "@/lib/quantity";

import { ProposalAllocationButton, type ProposalAllocationView } from "./proposal-allocation-button";

export type ReviewCashAdjustment = {
  kind: "sweep_dust_to_unallocated" | "top_up_from_unallocated";
  sourceId: string;
  sourceName: string;
  amountToman: string;
  label: string;
};

export type ReviewTrade = {
  symbol: string;
  status: "resolved" | "ambiguous" | "unresolved";
  insCode: string | null;
  name: string;
  candidates: { insCode: string; name: string }[];
  side: "buy" | "sell";
  date: string;
  executedTime?: string | null;
  quantity: string;
  priceRial: string;
  strategyTags: string;
  allocations?: ProposalAllocationView[];
  note: string;
  checkWarning: string | null;
  duplicateWarning?: string | null;
  excluded: boolean;
};

const statusBadge = {
  resolved: <Badge variant="secondary">پیدا شد</Badge>,
  ambiguous: <Badge variant="outline">تأیید کنید</Badge>,
  unresolved: <Badge variant="destructive">نامشخص</Badge>,
};

const sideOptions = [
  { value: "buy", label: "خرید" },
  { value: "sell", label: "فروش" },
];

function TradeRow({
  trade,
  index,
  editable,
  pending,
  sources,
  holdersByInsCode,
  onEdit,
}: {
  trade: ReviewTrade;
  index: number;
  editable: boolean;
  pending: boolean;
  sources: AccountSourceOption[];
  holdersByInsCode: Record<string, SymbolHolderOption[]>;
  onEdit: (change: Parameters<typeof editTradeImportAction>[0]["trades"][number]) => void;
}) {
  const [dateText, setDateText] = useState(trade.date);
  const [qtyText, setQtyText] = useState(trade.quantity);
  const [priceText, setPriceText] = useState(trade.priceRial);
  const [tagsText, setTagsText] = useState(trade.strategyTags);
  const [noteText, setNoteText] = useState(trade.note);

  const hasDuplicate = !trade.excluded && Boolean(trade.duplicateWarning);

  return (
    <TableRow className={trade.excluded ? "opacity-50" : hasDuplicate ? "bg-amber-50/70 dark:bg-amber-950/20" : undefined}>
      <TableCell>
        <Checkbox
          aria-label={`ثبت ${trade.symbol}`}
          checked={!trade.excluded}
          disabled={!editable || pending}
          onCheckedChange={(checked) => onEdit({ index, excluded: checked !== true })}
        />
      </TableCell>
      <TableCell className="min-w-28">
        {editable ? (
          <OptionSelect
            aria-label={`سمت معامله ${trade.symbol}`}
            value={trade.side}
            onValueChange={(side) => (side === "buy" || side === "sell") && onEdit({ index, side })}
            options={sideOptions}
          />
        ) : (
          <Badge variant={trade.side === "buy" ? "secondary" : "outline"}>{trade.side === "buy" ? "خرید" : "فروش"}</Badge>
        )}
      </TableCell>
      <TableCell className="min-w-52">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{trade.symbol}</span>
          {statusBadge[trade.status]}
          {hasDuplicate && <Badge variant="destructive">احتمال تکراری</Badge>}
          {trade.status === "resolved" && trade.name && <span className="text-xs text-muted-foreground">{trade.name}</span>}
        </div>
        <ProposalAllocationButton
          mode="quantity"
          insCode={trade.insCode}
          totalValue={qtyText}
          description={`${trade.side === "buy" ? "خرید" : "فروش"} ${trade.symbol} (${trade.date})`}
          editable={editable}
          pending={pending}
          sources={sources}
          symbolHolders={trade.side === "sell" && trade.insCode ? (holdersByInsCode[trade.insCode] ?? []) : undefined}
          allocations={trade.allocations ?? []}
          hint={
            trade.side === "sell"
              ? "اگر این سهم بین چند منبع سرمایه تقسیم شده، قبل از تأیید مشخص کنید فروش از کدام منبع باشد."
              : "می‌توانید کل خرید یا بخشی از آن را به یک یا چند منبع سرمایه نسبت دهید."
          }
          onSave={(slices) =>
            onEdit({
              index,
              allocations: slices.map((s) => ({
                capitalSourceId: s.capitalSourceId,
                sourceName: s.sourceName,
                quantity: s.value,
              })),
            })
          }
        />
        {trade.duplicateWarning && !trade.excluded && (
          <p className="mt-1 flex items-start gap-1 text-xs font-medium text-destructive">
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
            {trade.duplicateWarning}
          </p>
        )}
        {trade.checkWarning && (
          <p className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
            {trade.checkWarning}
          </p>
        )}
        {editable && trade.status === "ambiguous" && (
          <div className="mt-2 flex items-center gap-2">
            <OptionSelect
              aria-label={`نماد ${trade.symbol}`}
              value={trade.insCode ?? ""}
              onValueChange={(insCode) => onEdit({ index, insCode })}
              options={trade.candidates.map((candidate) => ({ value: candidate.insCode, label: candidate.name }))}
            />
            <Button size="sm" variant="outline" disabled={pending || !trade.insCode} onClick={() => onEdit({ index, insCode: trade.insCode! })}>
              <CheckIcon /> درست است
            </Button>
          </div>
        )}
        {editable && trade.status === "unresolved" && (
          <div className="mt-2">
            <InstrumentPicker value={null} onChange={(picked) => onEdit({ index, insCode: picked.insCode })} />
          </div>
        )}
      </TableCell>
      <TableCell className="min-w-32">
        <Input
          aria-label={`تاریخ معامله ${trade.symbol}`}
          value={dateText}
          disabled={!editable || pending}
          dir="ltr"
          className="text-left tabular-nums"
          onChange={(event) => setDateText(event.target.value)}
          onBlur={() => dateText !== trade.date && onEdit({ index, date: dateText })}
        />
        {trade.executedTime && (
          <p className="mt-1 text-xs text-muted-foreground tabular-nums" dir="ltr">
            ساعت {trade.executedTime}
          </p>
        )}
      </TableCell>
      <TableCell className="min-w-28">
        <Input
          aria-label={`تعداد ${trade.symbol}`}
          value={qtyText}
          disabled={!editable || pending}
          inputMode={isCryptoInsCode(trade.insCode) ? "decimal" : "numeric"}
          dir="ltr"
          className="text-left tabular-nums"
          onChange={(event) => setQtyText(event.target.value)}
          onBlur={() => qtyText !== trade.quantity && onEdit({ index, quantity: qtyText })}
        />
      </TableCell>
      <TableCell className="min-w-32">
        <Input
          aria-label={`قیمت ریالی ${trade.symbol}`}
          value={priceText}
          disabled={!editable || pending}
          inputMode="numeric"
          dir="ltr"
          className="text-left tabular-nums"
          onChange={(event) => setPriceText(event.target.value)}
          onBlur={() => priceText !== trade.priceRial && onEdit({ index, priceRial: priceText })}
        />
      </TableCell>
      <TableCell className="min-w-32">
        <Input
          aria-label={`تگ استراتژی ${trade.symbol}`}
          value={tagsText}
          disabled={!editable || pending}
          placeholder="اختیاری"
          onChange={(event) => setTagsText(event.target.value)}
          onBlur={() => tagsText !== trade.strategyTags && onEdit({ index, strategyTags: tagsText })}
        />
      </TableCell>
      <TableCell className="min-w-40">
        <Input
          aria-label={`یادداشت ${trade.symbol}`}
          value={noteText}
          disabled={!editable || pending}
          placeholder="اختیاری"
          onChange={(event) => setNoteText(event.target.value)}
          onBlur={() => noteText !== trade.note && onEdit({ index, note: noteText })}
        />
      </TableCell>
    </TableRow>
  );
}

export function TradeProposalReview({
  proposalId,
  editable,
  trades,
  sources = [],
  holdersByInsCode = {},
  cashAdjustments = [],
}: {
  proposalId: string;
  editable: boolean;
  trades: ReviewTrade[];
  sources?: AccountSourceOption[];
  holdersByInsCode?: Record<string, SymbolHolderOption[]>;
  cashAdjustments?: ReviewCashAdjustment[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmDuplicateOpen, setConfirmDuplicateOpen] = useState(false);
  const [selectedAdjustments, setSelectedAdjustments] = useState<Record<string, boolean>>({});

  const run = (action: () => Promise<ActionResult>, success?: string) =>
    startTransition(async () => {
      const result = await action();
      if (!result.ok) return void toast.error(result.error);
      if (success) toast.success(success);
      router.refresh();
    });

  const included = trades.filter((trade) => !trade.excluded);
  const blocking = included.filter((trade) => trade.status !== "resolved");
  const duplicateRows = trades
    .map((trade, index) => ({ trade, index }))
    .filter(({ trade }) => !trade.excluded && Boolean(trade.duplicateWarning));

  const activeAdjustments = cashAdjustments.filter((adj) => selectedAdjustments[`${adj.sourceId}:${adj.kind}`]);

  const approveNow = () => {
    setConfirmDuplicateOpen(false);
    run(
      () =>
        decideProposalAction({
          proposalId,
          decision: "approve",
          cashAdjustments: activeAdjustments.map((adj) => ({ sourceId: adj.sourceId, kind: adj.kind })),
        }),
      activeAdjustments.length > 0 ? "معامله‌ها و تراز خُرده‌نقد در دفتر کل ثبت شدند." : "معامله‌ها در دفتر کل ثبت شدند.",
    );
  };

  return (
    <div className="grid gap-6">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">ثبت</TableHead>
            <TableHead>سمت</TableHead>
            <TableHead>نماد</TableHead>
            <TableHead>تاریخ</TableHead>
            <TableHead className="text-end">تعداد</TableHead>
            <TableHead className="text-end">قیمت (ریال)</TableHead>
            <TableHead>تگ استراتژی</TableHead>
            <TableHead>یادداشت</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {trades.map((trade, index) => (
            <TradeRow
              key={`${trade.symbol}-${trade.date}-${trade.side}-${index}`}
              trade={trade}
              index={index}
              editable={editable}
              pending={pending}
              sources={sources}
              holdersByInsCode={holdersByInsCode}
              onEdit={(change) => run(() => editTradeImportAction({ proposalId, trades: [change] }))}
            />
          ))}
        </TableBody>
      </Table>

      {editable && cashAdjustments.length > 0 && (
        <div className="grid gap-2.5 rounded-lg border bg-muted/30 p-3.5">
          <div className="text-sm font-medium">تراز اختلاف خُرده‌نقد با پول آزاد (اختیاری)</div>
          <div className="grid gap-2">
            {cashAdjustments.map((adj) => {
              const key = `${adj.sourceId}:${adj.kind}`;
              const checked = Boolean(selectedAdjustments[key]);
              return (
                <label key={key} className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={checked}
                    disabled={pending}
                    onCheckedChange={(next) =>
                      setSelectedAdjustments((prev) => ({
                        ...prev,
                        [key]: next === true,
                      }))
                    }
                  />
                  <span>{adj.label}</span>
                </label>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            اگر تیک نزنید، خُرده‌نقد تا ۹۰۰ هزار تومان همان‌جا پارک می‌ماند و در خریدهای بعدی مزاحمت یا سؤال اضافه ایجاد نمی‌کند.
          </p>
        </div>
      )}

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant={duplicateRows.length > 0 ? "destructive" : "default"}
            disabled={pending || included.length === 0 || blocking.length > 0}
            onClick={() => {
              if (duplicateRows.length > 0) setConfirmDuplicateOpen(true);
              else approveNow();
            }}
          >
            <CheckIcon /> {duplicateRows.length > 0 ? "تأیید و ثبت با وجود هشدار تکراری" : "تأیید و ثبت معامله‌ها"}
          </Button>
          {duplicateRows.length > 0 && duplicateRows.length < included.length && (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() =>
                run(
                  () =>
                    editTradeImportAction({
                      proposalId,
                      trades: duplicateRows.map(({ index }) => ({ index, excluded: true })),
                    }),
                  `${formatNumberFa(duplicateRows.length)} ردیف تکراری کنار گذاشته شد.`,
                )
              }
            >
              <CopyXIcon /> کنار گذاشتن ردیف‌های تکراری ({formatNumberFa(duplicateRows.length)})
            </Button>
          )}
          <Button variant="outline" disabled={pending} onClick={() => run(() => decideProposalAction({ proposalId, decision: "reject" }), "پیشنهاد رد شد.")}>
            <XIcon /> رد
          </Button>
          {blocking.length > 0 && (
            <span className="flex items-center gap-1 text-sm text-amber-700 dark:text-amber-400">
              <AlertTriangleIcon className="size-4" />
              {formatNumberFa(blocking.length)} ردیف هنوز نیاز به تأیید نماد یا قیمت دارد؛ تأییدش کنید یا تیکش را بردارید.
            </span>
          )}
        </div>
      )}

      <Dialog open={confirmDuplicateOpen} onOpenChange={setConfirmDuplicateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>مطمئنید این معامله‌ها تکراری نیستند؟</DialogTitle>
            <DialogDescription>
              {formatNumberFa(duplicateRows.length)} ردیف انتخاب‌شده با معامله‌های ثبت‌شده در دفتر کل یا پیشنهادهای دیگر مشابه است. اگر دوباره ثبت شوند،
              موجودی سهم و ماندهٔ نقد دو برابر محاسبه می‌شود.
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1.5 ps-5 text-xs text-muted-foreground">
            {duplicateRows.map(({ trade, index }) => (
              <li key={index}>{trade.duplicateWarning}</li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setConfirmDuplicateOpen(false)}>
              بازگشت و بررسی
            </Button>
            <Button variant="destructive" disabled={pending} onClick={approveNow}>
              بله، مطمئنم ثبت شود
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
