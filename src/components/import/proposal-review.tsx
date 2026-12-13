"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangleIcon, CheckIcon, XIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import { decideProposalAction, editImportAction, type ActionResult } from "@/app/(app)/import-actions";
import { OptionSelect } from "@/components/option-select";
import { InstrumentPicker } from "@/components/portfolio/instrument-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNumberFa } from "@/lib/format";

/** Proposal data with bigints as strings, so it can cross to the client. */
export type ReviewPosition = {
  symbol: string;
  description: string;
  status: "resolved" | "ambiguous" | "unresolved";
  insCode: string | null;
  name: string;
  candidates: { insCode: string; name: string }[];
  quantity: string;
  avgPrice: string;
  cost: string;
  checkWarning: string | null;
  excluded: boolean;
};

const statusBadge = {
  resolved: <Badge variant="secondary">پیدا شد</Badge>,
  ambiguous: <Badge variant="outline">تأیید کنید</Badge>,
  unresolved: <Badge variant="destructive">نامشخص</Badge>,
};

export function ProposalReview({
  proposalId,
  editable,
  date,
  cash,
  positions,
}: {
  proposalId: string;
  editable: boolean;
  date: string;
  cash: string;
  positions: ReviewPosition[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [dateText, setDateText] = useState(date);
  const [cashText, setCashText] = useState(cash);

  const run = (action: () => Promise<ActionResult>, success?: string, after?: () => void) =>
    startTransition(async () => {
      const result = await action();
      if (!result.ok) return void toast.error(result.error);
      if (success) toast.success(success);
      after?.();
      router.refresh();
    });

  const edit = (patch: Parameters<typeof editImportAction>[0]) => run(() => editImportAction(patch));
  const blocking = positions.filter((position) => !position.excluded && position.status !== "resolved");

  return (
    <div className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="review-date">تاریخ تراز</FieldLabel>
          <Input
            id="review-date"
            value={dateText}
            disabled={!editable}
            dir="ltr"
            className="text-left tabular-nums"
            onChange={(event) => setDateText(event.target.value)}
            onBlur={() => dateText !== date && edit({ proposalId, date: dateText })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="review-cash">مانده‌ی نقد (ریال)</FieldLabel>
          <Input
            id="review-cash"
            value={cashText}
            disabled={!editable}
            placeholder="از پنل کارگزاری: «مانده»"
            inputMode="numeric"
            dir="ltr"
            className="text-left tabular-nums"
            onChange={(event) => setCashText(event.target.value)}
            onBlur={() => cashText !== cash && edit({ proposalId, cashRial: cashText })}
          />
        </Field>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">ثبت</TableHead>
            <TableHead>نماد در کارگزاری</TableHead>
            <TableHead>نماد در بازار</TableHead>
            <TableHead className="text-end">تعداد</TableHead>
            <TableHead className="text-end">میانگین خرید (ریال)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {positions.map((position, index) => (
            <TableRow key={`${position.symbol}-${index}`} className={position.excluded ? "opacity-50" : undefined}>
              <TableCell>
                <Checkbox
                  aria-label={`ثبت ${position.symbol}`}
                  checked={!position.excluded}
                  disabled={!editable || pending}
                  onCheckedChange={(checked) => edit({ proposalId, positions: [{ index, excluded: checked !== true }] })}
                />
              </TableCell>
              <TableCell>
                <div className="font-medium">{position.symbol}</div>
                {position.description && <div className="text-xs text-muted-foreground">{position.description}</div>}
              </TableCell>
              <TableCell className="min-w-56">
                <div className="flex items-center gap-2">
                  {statusBadge[position.status]}
                  {position.status === "resolved" && <span className="text-sm">{position.name}</span>}
                </div>
                {position.checkWarning && (
                  <p className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                    {position.checkWarning}
                  </p>
                )}
                {editable && position.status === "ambiguous" && (
                  <div className="mt-2 flex items-center gap-2">
                    <OptionSelect
                      aria-label={`نماد ${position.symbol}`}
                      value={position.insCode ?? ""}
                      onValueChange={(insCode) => edit({ proposalId, positions: [{ index, insCode }] })}
                      options={position.candidates.map((candidate) => ({ value: candidate.insCode, label: candidate.name }))}
                    />
                    <Button size="sm" variant="outline" disabled={pending || !position.insCode} onClick={() => edit({ proposalId, positions: [{ index, insCode: position.insCode! }] })}>
                      <CheckIcon /> درست است
                    </Button>
                  </div>
                )}
                {editable && position.status === "unresolved" && (
                  <div className="mt-2">
                    <InstrumentPicker value={null} onChange={(picked) => edit({ proposalId, positions: [{ index, insCode: picked.insCode }] })} />
                  </div>
                )}
              </TableCell>
              <TableCell className="text-end tabular-nums">{position.quantity}</TableCell>
              <TableCell className="text-end tabular-nums">{position.avgPrice}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={pending || blocking.length > 0}
            onClick={() => run(() => decideProposalAction({ proposalId, decision: "approve" }), "تراز افتتاحیه ثبت شد.")}
          >
            <CheckIcon /> تأیید و ثبت
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => run(() => decideProposalAction({ proposalId, decision: "reject" }), "پیشنهاد رد شد.")}>
            <XIcon /> رد
          </Button>
          {blocking.length > 0 && (
            <span className="flex items-center gap-1 text-sm text-amber-700 dark:text-amber-400">
              <AlertTriangleIcon className="size-4" />
              {formatNumberFa(blocking.length)} ردیف هنوز نماد مشخص ندارد؛ انتخابش کنید یا تیکش را بردارید.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
