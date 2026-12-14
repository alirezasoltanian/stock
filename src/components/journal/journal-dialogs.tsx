"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2Icon, PlusIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import { createJournalEntryAction, reviewJournalEntryAction } from "@/app/(app)/journal-actions";
import { OptionSelect } from "@/components/option-select";
import { InstrumentPicker, type PickedInstrument } from "@/components/portfolio/instrument-picker";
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
import { toLatinDigits } from "@/lib/dates";
import {
  ACTION_LABELS,
  BIAS_LABELS,
  EMOTION_LABELS,
  HORIZON_LABELS,
  QUADRANT_LABELS,
  plannedRiskReward,
  processOutcomeQuadrant,
  type DecisionAction,
  type QualityRating,
  type RuleAdherence,
} from "@/lib/journal/metrics";

const numberInput = { inputMode: "numeric" as const, dir: "ltr" as const, className: "text-left tabular-nums" };

const horizonOptions = Object.entries(HORIZON_LABELS).map(([value, label]) => ({ value, label }));
const emotionOptions = Object.entries(EMOTION_LABELS).map(([value, label]) => ({ value, label }));
const biasEntries = Object.entries(BIAS_LABELS);

function parseDraftBigint(raw: string): bigint | null {
  const cleaned = toLatinDigits(raw).replace(/[,\s٬]/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const val = BigInt(cleaned);
  return val > 0n ? val : null;
}

export function NewDecisionDialog({ today }: { today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [instrument, setInstrument] = useState<PickedInstrument | null>(null);
  const [manualSymbol, setManualSymbol] = useState("");
  const [action, setAction] = useState<DecisionAction>("buy");
  const [decidedOn, setDecidedOn] = useState(today);
  const [horizon, setHorizon] = useState<"scalp" | "swing" | "position" | "long_term">("swing");
  const [thesis, setThesis] = useState("");
  const [invalidation, setInvalidation] = useState("");
  const [preMortem, setPreMortem] = useState("");
  const [entryPrice, setEntryPrice] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [targetPrice, setTargetPrice] = useState("");
  const [quantity, setQuantity] = useState("");
  const [confidence, setConfidence] = useState(3);
  const [emotionalState, setEmotionalState] = useState<"calm" | "fomo" | "anxious" | "revenge" | "overconfident" | "bored">("calm");
  const [biases, setBiases] = useState<string[]>([]);
  const [strategyTags, setStrategyTags] = useState("");
  const [reviewOn, setReviewOn] = useState("");

  const symbol = instrument?.symbol ?? manualSymbol.trim();
  const liveRR =
    action === "buy" || action === "sell"
      ? plannedRiskReward({
          side: action,
          entryPriceRial: parseDraftBigint(entryPrice),
          stopLossRial: parseDraftBigint(stopLoss),
          targetPriceRial: parseDraftBigint(targetPrice),
        })
      : null;

  const toggleBias = (code: string, checked: boolean) =>
    setBiases((prev) => (checked ? [...new Set([...prev, code])] : prev.filter((item) => item !== code)));

  const submit = () =>
    startTransition(async () => {
      const result = await createJournalEntryAction({
        insCode: instrument?.insCode,
        symbol,
        action,
        decidedOn,
        horizon,
        thesis,
        invalidation,
        preMortem,
        entryPriceRial: entryPrice,
        stopLossRial: stopLoss,
        targetPriceRial: targetPrice,
        quantity,
        confidence,
        emotionalState,
        biases,
        strategyTags,
        reviewOn,
      });
      if (!result.ok) return void toast.error(result.error);
      toast.success("تصمیم در ژورنال ثبت شد.");
      setOpen(false);
      setThesis("");
      setInvalidation("");
      setPreMortem("");
      setBiases([]);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <PlusIcon /> تصمیم جدید
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>ثبت تصمیم در ژورنال</DialogTitle>
          <DialogDescription>
            تز و شرایط پیش از معامله را همین الان ثبت کنید؛ پس از ثبت تغییر نمی‌کند تا سوگیری پس‌نگری وارد تحلیل نشود.
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              aria-label="نوع تصمیم"
              value={[action]}
              onValueChange={(value) => value[0] && setAction(value[0] as DecisionAction)}
              variant="outline"
            >
              {(Object.entries(ACTION_LABELS) as [DecisionAction, string][]).map(([value, label]) => (
                <ToggleGroupItem key={value} value={value}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {liveRR !== null && (
              <Badge variant={liveRR >= 2 ? "secondary" : "outline"} className="tabular-nums">
                نسبت پاداش به ریسک: {(Math.round(liveRR * 100) / 100).toLocaleString("fa-IR")}R
              </Badge>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>جستجوی نماد</FieldLabel>
              <InstrumentPicker value={instrument} onChange={setInstrument} />
            </Field>
            <Field>
              <FieldLabel htmlFor="journal-symbol">یا نام نماد</FieldLabel>
              <Input
                id="journal-symbol"
                value={instrument ? instrument.symbol : manualSymbol}
                disabled={Boolean(instrument)}
                onChange={(event) => setManualSymbol(event.target.value)}
                placeholder="مثلاً فولاد"
              />
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="journal-thesis">تز سرمایه‌گذاری (چرا الان؟)</FieldLabel>
            <Textarea
              id="journal-thesis"
              rows={2}
              value={thesis}
              onChange={(event) => setThesis(event.target.value)}
              placeholder="دلیل قابل ابطال: مثلاً رشد فروش ماهانه کدال + واکنش روی حمایت..."
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="journal-invalidation">شرط ابطال تز</FieldLabel>
              <Textarea
                id="journal-invalidation"
                rows={2}
                value={invalidation}
                onChange={(event) => setInvalidation(event.target.value)}
                placeholder="چه اتفاقی بیفتد یعنی فرضیه‌ام غلط بوده؟"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="journal-premortem">پیش‌مرگ (Pre-Mortem)</FieldLabel>
              <Textarea
                id="journal-premortem"
                rows={2}
                value={preMortem}
                onChange={(event) => setPreMortem(event.target.value)}
                placeholder="اگر این معامله ضرر سنگین کرد، محتمل‌ترین دلیلش چیست؟"
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <Field>
              <FieldLabel htmlFor="journal-entry">قیمت ورود (ریال)</FieldLabel>
              <Input id="journal-entry" value={entryPrice} onChange={(event) => setEntryPrice(event.target.value)} {...numberInput} />
            </Field>
            <Field>
              <FieldLabel htmlFor="journal-stop">حد ضرر (ریال)</FieldLabel>
              <Input id="journal-stop" value={stopLoss} onChange={(event) => setStopLoss(event.target.value)} {...numberInput} />
            </Field>
            <Field>
              <FieldLabel htmlFor="journal-target">قیمت هدف (ریال)</FieldLabel>
              <Input id="journal-target" value={targetPrice} onChange={(event) => setTargetPrice(event.target.value)} {...numberInput} />
            </Field>
            <Field>
              <FieldLabel htmlFor="journal-qty">تعداد سهم</FieldLabel>
              <Input id="journal-qty" value={quantity} onChange={(event) => setQuantity(event.target.value)} {...numberInput} />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <Field>
              <FieldLabel htmlFor="journal-date">تاریخ تصمیم</FieldLabel>
              <Input id="journal-date" value={decidedOn} onChange={(event) => setDecidedOn(event.target.value)} {...numberInput} />
            </Field>
            <Field>
              <FieldLabel htmlFor="journal-review-on">تاریخ بازبینی</FieldLabel>
              <Input
                id="journal-review-on"
                value={reviewOn}
                onChange={(event) => setReviewOn(event.target.value)}
                placeholder="۱۴۰۵/۱۰/۰۱"
                {...numberInput}
              />
            </Field>
            <Field>
              <FieldLabel>افق زمانی</FieldLabel>
              <OptionSelect
                aria-label="افق زمانی"
                value={horizon}
                onValueChange={(v) => setHorizon(v as typeof horizon)}
                options={horizonOptions}
              />
            </Field>
            <Field>
              <FieldLabel>حالت ذهنی</FieldLabel>
              <OptionSelect
                aria-label="حالت ذهنی"
                value={emotionalState}
                onValueChange={(v) => setEmotionalState(v as typeof emotionalState)}
                options={emotionOptions}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>سطح اطمینان (۱ تا ۵)</FieldLabel>
              <ToggleGroup
                aria-label="سطح اطمینان"
                value={[String(confidence)]}
                onValueChange={(value) => value[0] && setConfidence(Number(value[0]))}
                variant="outline"
              >
                {[1, 2, 3, 4, 5].map((level) => (
                  <ToggleGroupItem key={level} value={String(level)}>
                    {level.toLocaleString("fa-IR")}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor="journal-tags">تگ استراتژی</FieldLabel>
              <Input
                id="journal-tags"
                value={strategyTags}
                onChange={(event) => setStrategyTags(event.target.value)}
                placeholder="مثلاً بنیادی، چرخش صنعت"
              />
            </Field>
          </div>

          <Field>
            <FieldLabel>خودارزیابی سوگیری‌های شناختی</FieldLabel>
            <FieldDescription>اگر حس می‌کنید هر یک از این تله‌ها در این تصمیم دخیل است تیک بزنید.</FieldDescription>
            <div className="grid gap-2 pt-1 sm:grid-cols-2">
              {biasEntries.map(([code, label]) => (
                <label key={code} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={biases.includes(code)} onCheckedChange={(checked) => toggleBias(code, checked === true)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </Field>
        </FieldGroup>

        <DialogFooter>
          <Button disabled={pending || !symbol || thesis.trim().length < 3} onClick={submit}>
            ثبت تصمیم
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReviewDecisionDialog({ entryId, symbol }: { entryId: string; symbol: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [exitPrice, setExitPrice] = useState("");
  const [processQuality, setProcessQuality] = useState<QualityRating>("good");
  const [outcomeQuality, setOutcomeQuality] = useState<QualityRating>("good");
  const [adherence, setAdherence] = useState<RuleAdherence>("followed");
  const [lesson, setLesson] = useState("");

  const quadrant = processOutcomeQuadrant(processQuality, outcomeQuality);
  const quadInfo = QUADRANT_LABELS[quadrant];

  const submit = () =>
    startTransition(async () => {
      const result = await reviewJournalEntryAction({
        id: entryId,
        exitPriceRial: exitPrice,
        processQuality,
        outcomeQuality,
        ruleAdherence: adherence,
        lesson,
      });
      if (!result.ok) return void toast.error(result.error);
      toast.success("بازبینی تصمیم ثبت شد.");
      setOpen(false);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <CheckCircle2Icon /> بازبینی پس از نتیجه
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>بازبینی تصمیم {symbol}</DialogTitle>
          <DialogDescription>کیفیت فرآیند تصمیم‌گیری را جدا از نتیجهٔ شانسی بازار بسنجید.</DialogDescription>
        </DialogHeader>

        <FieldGroup className="grid gap-4">
          <Field>
            <FieldLabel htmlFor={`exit-price-${entryId}`}>قیمت خروج یا بررسی (ریال — اختیاری)</FieldLabel>
            <Input
              id={`exit-price-${entryId}`}
              value={exitPrice}
              onChange={(event) => setExitPrice(event.target.value)}
              placeholder="برای محاسبهٔ خودکار R-Multiple"
              {...numberInput}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>کیفیت فرآیند</FieldLabel>
              <ToggleGroup
                aria-label="کیفیت فرآیند"
                value={[processQuality]}
                onValueChange={(v) => v[0] && setProcessQuality(v[0] as QualityRating)}
                variant="outline"
              >
                <ToggleGroupItem value="good">فرآیند درست</ToggleGroupItem>
                <ToggleGroupItem value="bad">فرآیند غلط</ToggleGroupItem>
              </ToggleGroup>
            </Field>
            <Field>
              <FieldLabel>نتیجهٔ بازار</FieldLabel>
              <ToggleGroup
                aria-label="نتیجه بازار"
                value={[outcomeQuality]}
                onValueChange={(v) => v[0] && setOutcomeQuality(v[0] as QualityRating)}
                variant="outline"
              >
                <ToggleGroupItem value="good">نتیجه خوب</ToggleGroupItem>
                <ToggleGroupItem value="bad">نتیجه بد</ToggleGroupItem>
              </ToggleGroup>
            </Field>
          </div>

          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">جایگاه در ماتریس:</span>
            <Badge variant={quadrant === "dangerous_win" || quadrant === "discipline_error" ? "destructive" : "secondary"}>
              {quadInfo.title}
            </Badge>
          </div>

          <Field>
            <FieldLabel>پایبندی به قواعد شخصی</FieldLabel>
            <ToggleGroup
              aria-label="پایبندی به قواعد"
              value={[adherence]}
              onValueChange={(v) => v[0] && setAdherence(v[0] as RuleAdherence)}
              variant="outline"
            >
              <ToggleGroupItem value="followed">کامل</ToggleGroupItem>
              <ToggleGroupItem value="partial">نسبی</ToggleGroupItem>
              <ToggleGroupItem value="broken">نقض شد</ToggleGroupItem>
            </ToggleGroup>
          </Field>

          <Field>
            <FieldLabel htmlFor={`lesson-${entryId}`}>درس قابل اقدام برای آینده</FieldLabel>
            <Textarea
              id={`lesson-${entryId}`}
              rows={3}
              value={lesson}
              onChange={(event) => setLesson(event.target.value)}
              placeholder="دقیقاً چه کار یا قاعده‌ای را دفعهٔ بعد تکرار یا اصلاح می‌کنم؟"
            />
          </Field>
        </FieldGroup>

        <DialogFooter>
          <Button disabled={pending || lesson.trim().length < 2} onClick={submit}>
            ثبت بازبینی
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
