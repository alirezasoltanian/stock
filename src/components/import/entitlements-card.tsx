"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/toast";

import { resolveEntitlementAction } from "@/app/(app)/import-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DataTable, type DataTableColumn, type DataTableSortValue } from "@/components/ui/data-table";

export type EntitlementView = {
  id: string;
  label: string;
  quantity: string;
  quantitySort?: DataTableSortValue;
  estimate: string | null;
  estimateSort?: DataTableSortValue;
  isRights: boolean;
};

function CreditDialog({ item, today }: { item: EntitlementView; today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  const [pending, startTransition] = useTransition();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>واریز شد</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item.label} به حساب آمد؟</DialogTitle>
          <DialogDescription>
            {item.isRights
              ? "حق تقدم به‌صورت نماد جداگانه با بهای صفر به دارایی‌ها اضافه می‌شود."
              : "سهام جایزه با بهای صفر به همان نماد اضافه می‌شود و میانگین خرید پایین می‌آید."}
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={`credit-${item.id}`}>تاریخ واریز</FieldLabel>
          <Input id={`credit-${item.id}`} value={date} onChange={(event) => setDate(event.target.value)} dir="ltr" className="text-left tabular-nums" />
        </Field>
        <DialogFooter>
          <Button
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await resolveEntitlementAction({ id: item.id, decision: "credit", date });
                if (!result.ok) return void toast.error(result.error);
                toast.success("به دارایی‌ها اضافه شد.");
                setOpen(false);
                router.refresh();
              })
            }
          >
            ثبت واریز
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const baseEntitlementColumns: DataTableColumn[] = [
  { id: "label", label: "مورد" },
  { id: "quantity", label: "تعداد", align: "end", cellClassName: "tabular-nums" },
  { id: "estimate", label: "ارزش تقریبی", align: "end", cellClassName: "tabular-nums" },
];

const editableEntitlementColumns: DataTableColumn[] = [
  ...baseEntitlementColumns,
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

/** Bonus shares and rights that belong to the account but have not arrived yet. */
export function EntitlementsTable({ items, today, editable }: { items: EntitlementView[]; today: string; editable: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <DataTable
      storageKey="account-entitlements"
      caption="در انتظار واریز"
      columns={editable ? editableEntitlementColumns : baseEntitlementColumns}
      rows={items.map((item) => ({
        id: item.id,
        cells: {
          label: item.label,
          quantity: item.quantity,
          estimate: item.estimate ?? "—",
          actions: editable ? (
            <div className="flex justify-end gap-2">
              <CreditDialog item={item} today={today} />
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await resolveEntitlementAction({ id: item.id, decision: "dismiss" });
                    if (!result.ok) return void toast.error(result.error);
                    router.refresh();
                  })
                }
              >
                کنار بگذار
              </Button>
            </div>
          ) : null,
        },
        sortValues: {
          label: item.label,
          quantity: item.quantitySort ?? item.quantity,
          estimate: item.estimateSort ?? item.estimate,
        },
      }))}
    />
  );
}
