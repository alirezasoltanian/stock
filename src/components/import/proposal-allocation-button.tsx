"use client";

import { useState } from "react";
import { TagsIcon } from "lucide-react";

import {
  AllocationSplitEditor,
  type AccountSourceOption,
  type AllocationDraftRow,
  type SymbolHolderOption,
} from "@/components/capital/account-capital-dialogs";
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
import { formatToman } from "@/lib/format";
import { formatQuantityFa, parseQuantity } from "@/lib/quantity";

export type ProposalAllocationView = {
  capitalSourceId: string | null;
  sourceName: string;
  value: string;
};

export function ProposalAllocationButton({
  mode,
  insCode,
  totalValue,
  description,
  editable,
  pending,
  sources,
  symbolHolders,
  allocations,
  hint,
  onSave,
}: {
  mode: "quantity" | "amount";
  insCode?: string | null;
  totalValue: string;
  description: string;
  editable: boolean;
  pending: boolean;
  sources: AccountSourceOption[];
  symbolHolders?: SymbolHolderOption[];
  allocations: ProposalAllocationView[];
  hint?: string;
  onSave: (slices: { capitalSourceId: string | null; sourceName: string; value: string }[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [localSources, setLocalSources] = useState(sources);
  const [rows, setRows] = useState<AllocationDraftRow[]>([]);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setLocalSources(sources);
      setRows(
        allocations
          .filter((a) => Boolean(a.capitalSourceId))
          .map((a, idx) => ({ key: idx + 1, capitalSourceId: a.capitalSourceId!, value: a.value })),
      );
    }
    setOpen(next);
  };

  const renderBadgeLabel = (a: ProposalAllocationView) => {
    let formatted = "";
    if (a.value) {
      try {
        formatted =
          mode === "quantity"
            ? formatQuantityFa(parseQuantity(a.value, insCode, 0n), insCode)
            : formatToman(BigInt(a.value));
      } catch {
        formatted = a.value;
      }
    }
    return formatted ? `${a.sourceName} (${formatted})` : a.sourceName;
  };

  if (!editable) {
    if (allocations.length === 0) return null;
    return (
      <div className="mt-1 flex flex-wrap gap-1">
        {allocations.map((a, idx) => (
          <Badge key={`${a.capitalSourceId ?? a.sourceName}-${idx}`} variant="secondary" className="text-xs">
            {renderBadgeLabel(a)}
          </Badge>
        ))}
      </div>
    );
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {allocations.map((a, idx) => (
        <Badge key={`${a.capitalSourceId ?? a.sourceName}-${idx}`} variant="secondary" className="text-xs">
          {renderBadgeLabel(a)}
        </Badge>
      ))}
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger
          render={<Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs text-muted-foreground" disabled={pending} />}
        >
          <TagsIcon className="size-3" />
          {allocations.length > 0 ? "ویرایش منبع" : "تخصیص منبع"}
        </DialogTrigger>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>تخصیص منبع سرمایه پیش از ثبت</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <AllocationSplitEditor
            mode={mode}
            insCode={insCode}
            totalValue={totalValue}
            sources={localSources}
            symbolHolders={symbolHolders}
            rows={rows}
            onChange={setRows}
            onSourceCreated={(created) => setLocalSources((all) => [...all, created])}
            hint={hint}
          />
          <DialogFooter>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                const nameById = new Map(localSources.map((s) => [s.sourceId, s.name]));
                const slices = rows
                  .filter((r) => r.capitalSourceId && r.value.trim())
                  .map((r) => ({
                    capitalSourceId: r.capitalSourceId,
                    sourceName: nameById.get(r.capitalSourceId) ?? "",
                    value: r.value,
                  }));
                onSave(slices);
                setOpen(false);
              }}
            >
              ذخیره تخصیص
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
