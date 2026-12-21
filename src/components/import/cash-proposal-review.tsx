"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, XIcon } from "lucide-react";

import { decideProposalAction, editCashMoveAction, type ActionResult } from "@/app/(app)/import-actions";
import type { AccountSourceOption } from "@/components/capital/account-capital-dialogs";
import { OptionSelect } from "@/components/option-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";

import { ProposalAllocationButton, type ProposalAllocationView } from "./proposal-allocation-button";

export type ReviewCashMove = {
  kind: "deposit" | "withdrawal" | "dividend";
  date: string;
  amountRial: string;
  strategyTags: string;
  allocations?: ProposalAllocationView[];
  note: string;
  excluded: boolean;
};

const kindOptions = [
  { value: "deposit", label: "واریز به حساب" },
  { value: "withdrawal", label: "برداشت از حساب" },
  { value: "dividend", label: "سود نقدی" },
];

const kindLabels: Record<ReviewCashMove["kind"], string> = {
  deposit: "واریز",
  withdrawal: "برداشت",
  dividend: "سود نقدی",
};

function CashMoveRow({
  move,
  index,
  editable,
  pending,
  sources,
  onEdit,
}: {
  move: ReviewCashMove;
  index: number;
  editable: boolean;
  pending: boolean;
  sources: AccountSourceOption[];
  onEdit: (change: Parameters<typeof editCashMoveAction>[0]["moves"][number]) => void;
}) {
  const [dateText, setDateText] = useState(move.date);
  const [amountText, setAmountText] = useState(move.amountRial);
  const [tagsText, setTagsText] = useState(move.strategyTags);
  const [noteText, setNoteText] = useState(move.note);

  return (
    <TableRow className={move.excluded ? "opacity-50" : undefined}>
      <TableCell>
        <Checkbox
          aria-label={`ثبت ردیف ${index + 1}`}
          checked={!move.excluded}
          disabled={!editable || pending}
          onCheckedChange={(checked) => onEdit({ index, excluded: checked !== true })}
        />
      </TableCell>
      <TableCell className="min-w-36">
        {editable ? (
          <OptionSelect
            aria-label={`نوع جابه‌جایی ${index + 1}`}
            value={move.kind}
            onValueChange={(kind) =>
              (kind === "deposit" || kind === "withdrawal" || kind === "dividend") && onEdit({ index, kind })
            }
            options={kindOptions}
          />
        ) : (
          <Badge variant={move.kind === "withdrawal" ? "outline" : "secondary"}>{kindLabels[move.kind]}</Badge>
        )}
      </TableCell>
      <TableCell className="min-w-32">
        <Input
          aria-label={`تاریخ ردیف ${index + 1}`}
          value={dateText}
          disabled={!editable || pending}
          dir="ltr"
          className="text-left tabular-nums"
          onChange={(event) => setDateText(event.target.value)}
          onBlur={() => dateText !== move.date && onEdit({ index, date: dateText })}
        />
      </TableCell>
      <TableCell className="min-w-36">
        <Input
          aria-label={`مبلغ ریالی ردیف ${index + 1}`}
          value={amountText}
          disabled={!editable || pending}
          inputMode="numeric"
          dir="ltr"
          className="text-left tabular-nums"
          onChange={(event) => setAmountText(event.target.value)}
          onBlur={() => amountText !== move.amountRial && onEdit({ index, amountRial: amountText })}
        />
      </TableCell>
      <TableCell className="min-w-36">
        <Input
          aria-label={`تگ ردیف ${index + 1}`}
          value={tagsText}
          disabled={!editable || pending}
          placeholder="مثلاً رهن-مغازه"
          onChange={(event) => setTagsText(event.target.value)}
          onBlur={() => tagsText !== move.strategyTags && onEdit({ index, strategyTags: tagsText })}
        />
      </TableCell>
      <TableCell className="min-w-44">
        <Input
          aria-label={`یادداشت ردیف ${index + 1}`}
          value={noteText}
          disabled={!editable || pending}
          placeholder="توضیحات"
          onChange={(event) => setNoteText(event.target.value)}
          onBlur={() => noteText !== move.note && onEdit({ index, note: noteText })}
        />
        <ProposalAllocationButton
          mode="amount"
          totalValue={amountText}
          description={`${kindLabels[move.kind]} در ${move.date}`}
          editable={editable}
          pending={pending}
          sources={sources}
          allocations={move.allocations ?? []}
          hint="مشخص کنید این واریز، برداشت یا سود نقدی متعلق به کدام منبع سرمایه است."
          onSave={(slices) =>
            onEdit({
              index,
              allocations: slices.map((s) => ({
                capitalSourceId: s.capitalSourceId,
                sourceName: s.sourceName,
                amountRial: s.value,
              })),
            })
          }
        />
      </TableCell>
    </TableRow>
  );
}

export function CashProposalReview({
  proposalId,
  editable,
  moves,
  sources = [],
}: {
  proposalId: string;
  editable: boolean;
  moves: ReviewCashMove[];
  sources?: AccountSourceOption[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const run = (action: () => Promise<ActionResult>, success?: string) =>
    startTransition(async () => {
      const result = await action();
      if (!result.ok) return void toast.error(result.error);
      if (success) toast.success(success);
      router.refresh();
    });

  const included = moves.filter((move) => !move.excluded);

  return (
    <div className="grid gap-6">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">ثبت</TableHead>
            <TableHead>نوع</TableHead>
            <TableHead>تاریخ</TableHead>
            <TableHead className="text-end">مبلغ (ریال)</TableHead>
            <TableHead>تگ</TableHead>
            <TableHead>یادداشت</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {moves.map((move, index) => (
            <CashMoveRow
              key={`${move.kind}-${move.date}-${index}`}
              move={move}
              index={index}
              editable={editable}
              pending={pending}
              sources={sources}
              onEdit={(change) => run(() => editCashMoveAction({ proposalId, moves: [change] }))}
            />
          ))}
        </TableBody>
      </Table>

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={pending || included.length === 0}
            onClick={() => run(() => decideProposalAction({ proposalId, decision: "approve" }), "جابه‌جایی نقد در دفتر کل ثبت شد.")}
          >
            <CheckIcon /> تأیید و ثبت در دفتر کل
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => run(() => decideProposalAction({ proposalId, decision: "reject" }), "پیشنهاد رد شد.")}>
            <XIcon /> رد
          </Button>
        </div>
      )}
    </div>
  );
}
