"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import {
  createPersonalRuleAction,
  deletePersonalRuleAction,
  installRulePresetsAction,
  togglePersonalRuleAction,
} from "@/app/(app)/journal-actions";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  RULE_KIND_LABELS,
  type PersonalRuleKind,
  type PersonalRuleRecord,
  type RuleSeverity,
} from "@/lib/journal/rules-engine";

const kindOptions = (Object.entries(RULE_KIND_LABELS) as [PersonalRuleKind, string][]).map(([value, label]) => ({ value, label }));

function thresholdLabel(kind: PersonalRuleKind): string | null {
  switch (kind) {
    case "max_position_weight_pct":
    case "max_sector_weight_pct":
    case "max_trade_risk_pct":
      return "سقف مجاز (درصد)";
    case "min_cash_reserve_pct":
      return "حداقل نقدینگی (درصد)";
    case "min_risk_reward":
      return "حداقل نسبت (مثلاً 2)";
    case "max_trades_per_day":
      return "سقف تعداد در روز";
    default:
      return null;
  }
}

function formatRuleThreshold(rule: PersonalRuleRecord) {
  const p = rule.params;
  if (typeof p.maxPercent === "number") return `سقف ${p.maxPercent.toLocaleString("fa-IR")}٪`;
  if (typeof p.minPercent === "number") return `حداقل ${p.minPercent.toLocaleString("fa-IR")}٪`;
  if (typeof p.minRatio === "number") return `حداقل ${p.minRatio.toLocaleString("fa-IR")}R`;
  if (typeof p.maxCount === "number") return `حداکثر ${p.maxCount.toLocaleString("fa-IR")} در روز`;
  return null;
}

export function RulesPanel({ rules, editable }: { rules: PersonalRuleRecord[]; editable: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<PersonalRuleKind>("max_position_weight_pct");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<RuleSeverity>("hard");
  const [threshold, setThreshold] = useState("20");

  const tLabel = thresholdLabel(kind);

  const installPresets = () =>
    startTransition(async () => {
      const result = await installRulePresetsAction();
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.count ? `${result.count.toLocaleString("fa-IR")} قاعدهٔ استاندارد اضافه شد.` : "همهٔ قواعد استاندارد از قبل ثبت شده‌اند.");
      router.refresh();
    });

  const addRule = () =>
    startTransition(async () => {
      const result = await createPersonalRuleAction({
        kind,
        title,
        description,
        severity,
        threshold: tLabel ? threshold : undefined,
      });
      if (!result.ok) return void toast.error(result.error);
      toast.success("قاعدهٔ شخصی ثبت شد.");
      setOpen(false);
      setTitle("");
      setDescription("");
      router.refresh();
    });

  const toggle = (id: string, active: boolean) =>
    startTransition(async () => {
      const result = await togglePersonalRuleAction({ id, active });
      if (!result.ok) return void toast.error(result.error);
      router.refresh();
    });

  const remove = (id: string) =>
    startTransition(async () => {
      const result = await deletePersonalRuleAction({ id });
      if (!result.ok) return void toast.error(result.error);
      toast.success("قاعده حذف شد.");
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button size="sm" />}>
              <PlusIcon /> قاعدهٔ جدید
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>افزودن قاعدهٔ شخصی</DialogTitle>
                <DialogDescription>قواعد عددی به شکل قطعی روی سبد شما محاسبه می‌شوند و قواعد چک‌لیستی پیش از معامله یادآوری می‌شوند.</DialogDescription>
              </DialogHeader>
              <FieldGroup className="grid gap-4">
                <Field>
                  <FieldLabel>نوع قاعده</FieldLabel>
                  <OptionSelect
                    aria-label="نوع قاعده"
                    value={kind}
                    onValueChange={(v) => setKind(v as PersonalRuleKind)}
                    options={kindOptions}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="rule-title">عنوان</FieldLabel>
                  <Input
                    id="rule-title"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="مثلاً سقف ۲۰٪ برای هر نماد"
                  />
                </Field>
                {tLabel && (
                  <Field>
                    <FieldLabel htmlFor="rule-threshold">{tLabel}</FieldLabel>
                    <Input
                      id="rule-threshold"
                      value={threshold}
                      onChange={(event) => setThreshold(event.target.value)}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-left tabular-nums"
                    />
                  </Field>
                )}
                <Field>
                  <FieldLabel>شدت</FieldLabel>
                  <ToggleGroup
                    aria-label="شدت قاعده"
                    value={[severity]}
                    onValueChange={(v) => v[0] && setSeverity(v[0] as RuleSeverity)}
                    variant="outline"
                  >
                    <ToggleGroupItem value="hard">خط قرمز</ToggleGroupItem>
                    <ToggleGroupItem value="warn">هشدار</ToggleGroupItem>
                  </ToggleGroup>
                </Field>
                <Field>
                  <FieldLabel htmlFor="rule-desc">توضیح و چرایی (اختیاری)</FieldLabel>
                  <Textarea id="rule-desc" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
                </Field>
              </FieldGroup>
              <DialogFooter>
                <Button disabled={pending || title.trim().length < 2} onClick={addRule}>
                  ذخیرهٔ قاعده
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Button size="sm" variant="outline" disabled={pending} onClick={installPresets}>
            <SparklesIcon /> افزودن قواعد استاندارد پیشنهادی
          </Button>
        </div>
      )}

      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          هنوز قاعده‌ای ثبت نکرده‌اید. می‌توانید با دکمهٔ «افزودن قواعد استاندارد پیشنهادی» مجموعهٔ پایهٔ مدیریت ریسک بورس ایران را یک‌جا فعال کنید.
        </p>
      ) : (
        <div className="grid divide-y rounded-lg border">
          {rules.map((rule) => {
            const limitText = formatRuleThreshold(rule);
            return (
              <div key={rule.id} className={`flex flex-wrap items-start justify-between gap-3 p-3 ${rule.active ? "" : "opacity-55"}`}>
                <div className="flex items-start gap-3">
                  <Checkbox
                    aria-label={`فعال بودن ${rule.title}`}
                    checked={rule.active}
                    disabled={!editable || pending}
                    onCheckedChange={(checked) => toggle(rule.id, checked === true)}
                  />
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{rule.title}</span>
                      <Badge variant={rule.severity === "hard" ? "destructive" : "outline"}>
                        {rule.severity === "hard" ? "خط قرمز" : "هشدار"}
                      </Badge>
                      <Badge variant="secondary">{RULE_KIND_LABELS[rule.kind]}</Badge>
                      {limitText && <span className="text-xs text-muted-foreground tabular-nums">{limitText}</span>}
                    </div>
                    {rule.description && <p className="text-xs text-muted-foreground">{rule.description}</p>}
                  </div>
                </div>
                {editable && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`حذف ${rule.title}`}
                    disabled={pending}
                    onClick={() => remove(rule.id)}
                  >
                    <Trash2Icon />
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
