"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import { addMemoryAction, decideMemoryAction, deleteMemoryAction } from "@/app/(app)/assistant/actions";
import { OptionSelect } from "@/components/option-select";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { MEMORY_CATEGORY_LABELS, type MemoryCategory } from "@/lib/memory/service";

export type MemoryView = {
  id: string;
  category: MemoryCategory;
  source: "explicit" | "suggested" | "manual";
  content: string;
  reason: string | null;
};

const categoryOptions = (Object.entries(MEMORY_CATEGORY_LABELS) as [MemoryCategory, string][]).map(([value, label]) => ({
  value,
  label,
}));

const sourceLabels: Record<MemoryView["source"], string> = {
  explicit: "دستور صریح",
  suggested: "تأییدشده از پیشنهاد دستیار",
  manual: "ثبت دستی",
};

export function MemoryPanel({
  active,
  pending: pendingItems,
  editable,
}: {
  active: MemoryView[];
  pending: MemoryView[];
  editable: boolean;
}) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<MemoryCategory>("preference");
  const [content, setContent] = useState("");

  const add = () =>
    startTransition(async () => {
      const result = await addMemoryAction({ content, category });
      if (!result.ok) return void toast.error(result.error);
      toast.success("در حافظهٔ دستیار ذخیره شد.");
      setOpen(false);
      setContent("");
      router.refresh();
    });

  const decide = (memoryId: string, decision: "approve" | "dismiss") =>
    startTransition(async () => {
      const result = await decideMemoryAction({ memoryId, decision });
      if (!result.ok) return void toast.error(result.error);
      toast.success(decision === "approve" ? "به حافظهٔ فعال اضافه شد." : "پیشنهاد حافظه رد شد.");
      router.refresh();
    });

  const remove = (memoryId: string) =>
    startTransition(async () => {
      const result = await deleteMemoryAction({ memoryId });
      if (!result.ok) return void toast.error(result.error);
      toast.success("از حافظه حذف شد.");
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      {editable && (
        <div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button size="sm" variant="outline" />}>
              <PlusIcon /> افزودن نکته به حافظه
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>افزودن به حافظهٔ بلندمدت دستیار</DialogTitle>
                <DialogDescription>این نکته در گفتگوهای بعدی همراه دستیار می‌ماند تا سبک و محدودیت‌های شما را بداند.</DialogDescription>
              </DialogHeader>
              <FieldGroup className="grid gap-4">
                <Field>
                  <FieldLabel>دسته</FieldLabel>
                  <OptionSelect
                    aria-label="دسته حافظه"
                    value={category}
                    onValueChange={(v) => setCategory(v as MemoryCategory)}
                    options={categoryOptions}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="memory-content">متن نکته</FieldLabel>
                  <Textarea
                    id="memory-content"
                    rows={3}
                    value={content}
                    onChange={(event) => setContent(event.target.value)}
                    placeholder="مثلاً: در سهام زیان‌ده میانگین کم نمی‌کنم، یا تمرکزم روی صنایع دلاری است."
                  />
                </Field>
              </FieldGroup>
              <DialogFooter>
                <Button disabled={busy || content.trim().length < 3} onClick={add}>
                  ذخیره در حافظه
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}

      {pendingItems.length > 0 && (
        <div className="grid gap-2">
          <p className="text-xs font-medium text-amber-700 dark:text-amber-400">در انتظار تأیید شما (هنوز وارد حافظهٔ فعال نشده‌اند)</p>
          <div className="grid divide-y rounded-lg border border-amber-500/40">
            {pendingItems.map((item) => (
              <div key={item.id} className="flex flex-wrap items-start justify-between gap-3 p-3">
                <div className="grid gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{MEMORY_CATEGORY_LABELS[item.category]}</Badge>
                    <span className="text-sm font-medium">{item.content}</span>
                  </div>
                  {item.reason && <p className="text-xs text-muted-foreground">دلیل پیشنهاد دستیار: {item.reason}</p>}
                </div>
                {editable && (
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => decide(item.id, "approve")}>
                      <CheckIcon /> تأیید
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(item.id, "dismiss")}>
                      <XIcon /> رد
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {active.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          حافظهٔ فعال هنوز خالی است. در گفتگو بگویید «یادت بمونه...» یا از دکمهٔ بالا دستی اضافه کنید.
        </p>
      ) : (
        <div className="grid divide-y rounded-lg border">
          {active.map((item) => (
            <div key={item.id} className="flex items-start justify-between gap-3 p-3">
              <div className="grid gap-1">
                <p className="text-sm">{item.content}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{MEMORY_CATEGORY_LABELS[item.category]}</Badge>
                  <span className="text-xs text-muted-foreground">{sourceLabels[item.source]}</span>
                </div>
              </div>
              {editable && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`حذف حافظه ${item.content}`}
                  disabled={busy}
                  onClick={() => remove(item.id)}
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
