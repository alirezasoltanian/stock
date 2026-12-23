"use client";

import * as React from "react";
import { ArrowRightIcon, CheckIcon, CircleHelpIcon } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";

export interface QuestionnaireOption {
  id: string;
  label: string;
  description?: string;
}

export interface QuestionnaireQuestion {
  id: string;
  type: "single" | "multi" | "text";
  title: string;
  description?: string;
  options?: QuestionnaireOption[];
  allowOther?: boolean;
  placeholder?: string;
  required?: boolean;
}

export interface QuestionnaireAnswer {
  choices?: string[];
  other?: string;
  text?: string;
  skipped?: boolean;
}

export type QuestionnaireAnswers = Record<string, QuestionnaireAnswer>;

const OTHER = "__other";

function toPersianDigits(value: number | string) {
  return String(value).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
}

function isAnswered(q: QuestionnaireQuestion, a: QuestionnaireAnswer | undefined) {
  if (!a || a.skipped) return false;
  if (q.type === "text") return (a.text ?? "").trim().length > 0;
  const choices = a.choices ?? [];
  if (choices.length === 0) return false;
  if (choices.includes(OTHER) && choices.length === 1) return (a.other ?? "").trim().length > 0;
  return true;
}

export function describeAnswer(q: QuestionnaireQuestion, a: QuestionnaireAnswer | undefined) {
  if (!a || a.skipped || !isAnswered(q, a)) return undefined;
  if (q.type === "text") return a.text?.trim();
  return (a.choices ?? [])
    .map((id) => (id === OTHER ? (a.other ?? "").trim() : q.options?.find((o) => o.id === id)?.label))
    .filter(Boolean)
    .join("، ");
}

function tabIndexFor(q: QuestionnaireQuestion, a: QuestionnaireAnswer | undefined) {
  const first = a?.choices?.[0];
  if (!first) return 0;
  if (first === OTHER) return q.options?.length ?? 0;
  return Math.max(0, q.options?.findIndex((o) => o.id === first) ?? 0);
}

function KeyCap({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <kbd
      aria-hidden="true"
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 font-sans text-[11px] font-medium text-muted-foreground tabular-nums",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

function OptionRow({
  index,
  label,
  description,
  multi,
  checked,
  disabled,
  tabbable,
  onToggle,
  children,
}: {
  index: number;
  tabbable: boolean;
  label: string;
  description?: string;
  multi: boolean;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-slot="questionnaire-option"
      data-checked={checked ? "" : undefined}
      className={cn(
        "group/option relative flex flex-col rounded-lg border transition-colors duration-150",
        checked ? "border-primary/40 bg-primary/5" : "border-transparent hover:bg-muted/70",
      )}
    >
      <button
        type="button"
        role={multi ? "checkbox" : "radio"}
        aria-checked={checked}
        disabled={disabled}
        data-option-index={index}
        tabIndex={tabbable ? 0 : -1}
        onClick={onToggle}
        className={cn(
          "flex w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-start outline-none pointer-coarse:min-h-11",
          "focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
        )}
      >
        <KeyCap className={cn("mt-0.5 shrink-0", checked && "border-primary bg-primary text-primary-foreground")}>
          {toPersianDigits(index + 1)}
        </KeyCap>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground">{label}</span>
          {description ? <span className="text-xs text-muted-foreground text-pretty">{description}</span> : null}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "mt-0.5 grid size-4 shrink-0 place-items-center transition-[background-color,box-shadow] duration-150 [&_svg]:size-3",
            multi ? "rounded-[4px]" : "rounded-full",
            checked
              ? multi
                ? "bg-primary text-primary-foreground"
                : "border-[5px] border-primary bg-background"
              : "border border-muted-foreground/40 bg-background",
          )}
        >
          {multi ? (
            <CheckIcon
              strokeWidth={2.5}
              className={cn("transition-[opacity,scale] duration-150", checked ? "scale-100 opacity-100" : "scale-50 opacity-0")}
            />
          ) : null}
        </span>
      </button>
      {children}
    </div>
  );
}

export interface QuestionnaireProps
  extends Omit<React.ComponentProps<"section">, "title" | "onSubmit" | "defaultValue"> {
  questions: QuestionnaireQuestion[];
  title?: React.ReactNode;
  value?: QuestionnaireAnswers;
  defaultValue?: QuestionnaireAnswers;
  onValueChange?: (answers: QuestionnaireAnswers) => void;
  onSubmit?: (answers: QuestionnaireAnswers) => void;
  onDismiss?: () => void;
  submitted?: boolean;
  dismissed?: boolean;
  disabled?: boolean;
  submitLabel?: string;
}

/**
 * Adapted from chatcn's Questionnaire component (https://chatcn.dev/r/questionnaire.json)
 * for Persian RTL and base-nova tokens: single choice, multi-select, free text, Other,
 * stepper with review (or direct submit for a single question), and compact submitted summary.
 */
export function Questionnaire({
  questions,
  title = "لطفاً انتخاب کنید",
  value: valueProp,
  defaultValue = {},
  onValueChange,
  onSubmit,
  onDismiss,
  submitted = false,
  dismissed = false,
  disabled = false,
  submitLabel = "ارسال پاسخ",
  className,
  ...props
}: QuestionnaireProps) {
  const [valueState, setValueState] = React.useState<QuestionnaireAnswers>(defaultValue);
  const answers = valueProp ?? valueState;
  const [step, setStep] = React.useState(0);
  const rootRef = React.useRef<HTMLElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const headingId = React.useId();
  const total = questions.length;
  const singleQuestion = total === 1;
  const reviewing = !singleQuestion && step >= total;
  const question = questions[step];
  const answer = question ? answers[question.id] : undefined;

  const setAnswer = (id: string, next: QuestionnaireAnswer) => {
    const out = { ...answers, [id]: next };
    if (valueProp === undefined) setValueState(out);
    onValueChange?.(out);
  };

  const go = (to: number) => {
    const target = Math.max(0, Math.min(total, to));
    if (target === step) return;
    setStep(target);
  };

  const focusedInside = React.useRef(false);
  React.useEffect(() => {
    if (!focusedInside.current) return;
    const body = bodyRef.current;
    if (!body) return;
    const target =
      body.querySelector<HTMLElement>("[aria-checked=true]") ??
      body.querySelector<HTMLElement>("[data-option-index='0'], textarea");
    target?.focus({ preventScroll: true });
  }, [step]);

  const toggle = (q: QuestionnaireQuestion, id: string) => {
    if (disabled) return;
    const current = answers[q.id]?.choices ?? [];
    let choices: string[];
    if (q.type === "multi") {
      choices = current.includes(id) ? current.filter((c) => c !== id) : [...current, id];
    } else {
      choices = current.includes(id) ? current : [id];
    }
    setAnswer(q.id, { ...answers[q.id], choices, skipped: false });
    if (id === OTHER && choices.includes(OTHER)) {
      requestAnimationFrame(() =>
        bodyRef.current?.querySelector<HTMLInputElement>("[data-slot=questionnaire-other]")?.focus({ preventScroll: true }),
      );
    }
  };

  const advance = () => {
    if (singleQuestion) {
      onSubmit?.(answers);
      return;
    }
    go(step + 1);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (disabled || !question || reviewing || question.type === "text") return;
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    const options = Array.from(bodyRef.current?.querySelectorAll<HTMLButtonElement>("[data-option-index]") ?? []);
    const i = options.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        i === -1
          ? 0
          : event.key === "ArrowDown"
            ? (i + 1) % options.length
            : (i - 1 + options.length) % options.length;
      options[next]?.focus();
      return;
    }
    const asciiKey = event.key.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
    const n = Number.parseInt(asciiKey, 10);
    if (!Number.isNaN(n) && n >= 1 && n <= options.length) {
      event.preventDefault();
      options[n - 1]?.focus();
      options[n - 1]?.click();
      return;
    }
    if (event.key === "Enter" && !event.metaKey) {
      const onOption = target.dataset.optionIndex !== undefined;
      if (onOption) {
        event.preventDefault();
        const picked = target.getAttribute("aria-checked") === "true";
        if (question.type === "single" && !picked) target.click();
        else if (isAnswered(question, answer)) advance();
        else target.click();
      } else if (isAnswered(question, answer) && target.tagName !== "BUTTON") {
        event.preventDefault();
        advance();
      }
    }
  };

  if (submitted) {
    const answeredCount = questions.filter((q) => isAnswered(q, answers[q.id])).length;
    return (
      <section
        aria-labelledby={headingId}
        data-slot="questionnaire"
        data-state-submitted=""
        className={cn("flex flex-col gap-2 rounded-xl border bg-muted/30 p-3 text-sm", className)}
        {...props}
      >
        <p id={headingId} className="flex items-center gap-2 text-xs text-muted-foreground">
          <CheckIcon aria-hidden="true" className="size-3.5 text-foreground" />
          {dismissed
            ? "پرسش رد شد تا دستیار با فرض خودش ادامه دهد."
            : `پاسخ به ${toPersianDigits(answeredCount)} از ${toPersianDigits(total)} پرسش ثبت شد`}
        </p>
        {!dismissed && (
          <dl className="ms-1.5 flex flex-col gap-1.5 border-s border-border ps-3">
            {questions.map((q) => (
              <div key={q.id} className="flex min-w-0 flex-col text-xs">
                <dt className="text-muted-foreground">{q.title}</dt>
                <dd className="font-medium text-foreground">
                  {describeAnswer(q, answers[q.id]) ?? <span className="font-normal text-muted-foreground">رد شده</span>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    );
  }

  const totalChoices = (question?.options?.length ?? 0) + (question?.allowOther ? 1 : 0);

  return (
    <section
      ref={rootRef}
      aria-labelledby={headingId}
      data-slot="questionnaire"
      onFocus={() => {
        focusedInside.current = true;
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) focusedInside.current = false;
      }}
      onKeyDown={onKeyDown}
      className={cn("flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-sm text-foreground shadow-xs", className)}
      {...props}
    >
      <header className="flex min-h-11 items-center gap-2.5 border-b px-3.5 py-2">
        <CircleHelpIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h3 id={headingId} className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
          {title}
        </h3>
        {!singleQuestion && (
          <nav aria-label="مراحل پرسش" className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
              {reviewing ? "بازبینی" : `${toPersianDigits(step + 1)} از ${toPersianDigits(total)}`}
            </span>
            <ol className="flex items-center gap-1">
              {questions.map((q, i) => {
                const done = isAnswered(q, answers[q.id]) || answers[q.id]?.skipped;
                const current = i === step;
                return (
                  <li key={q.id}>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`پرسش ${toPersianDigits(i + 1)}${done ? "، پاسخ‌داده‌شده" : ""}`}
                      aria-current={current ? "step" : undefined}
                      onClick={() => go(i)}
                      className="grid h-6 w-5 place-items-center rounded focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span
                        className={cn(
                          "block h-1 w-full rounded-full transition-colors duration-150",
                          current ? "bg-primary" : done ? "bg-foreground/45" : "bg-muted-foreground/25",
                        )}
                      />
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
        {onDismiss ? (
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={onDismiss}>
            رد همه
          </Button>
        ) : null}
      </header>

      <div ref={bodyRef} className="p-2.5">
        {reviewing ? (
          <div key="review" className="flex flex-col gap-3 px-1.5 pt-1">
            <p className="text-sm font-medium text-foreground">مرور انتخاب‌های شما</p>
            <dl className="flex flex-col">
              {questions.map((q, i) => {
                const text = describeAnswer(q, answers[q.id]);
                return (
                  <div key={q.id} className="flex min-w-0 items-start gap-3 border-t border-border/70 py-2.5 first:border-t-0">
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <dt className="text-xs text-muted-foreground">{q.title}</dt>
                      <dd className={cn("text-sm", text ? "font-medium text-foreground" : "text-muted-foreground")}>
                        {text ?? "رد شده"}
                      </dd>
                    </div>
                    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={() => go(i)}>
                      ویرایش
                    </Button>
                  </div>
                );
              })}
            </dl>
          </div>
        ) : question ? (
          <div key={question.id} className="flex flex-col gap-2.5 pt-1">
            <div className="flex flex-col gap-1 px-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <p id={`${headingId}-q`} className="text-sm font-medium text-foreground text-balance">
                  {question.title}
                </p>
                {question.type === "multi" && (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">چندانتخابی</span>
                )}
              </div>
              {question.description ? <p className="text-xs text-muted-foreground text-pretty">{question.description}</p> : null}
            </div>

            {question.type === "text" ? (
              <div className="px-1.5">
                <textarea
                  aria-labelledby={`${headingId}-q`}
                  disabled={disabled}
                  value={answer?.text ?? ""}
                  rows={3}
                  placeholder={question.placeholder ?? "پاسخ خود را بنویسید…"}
                  onChange={(event) => setAnswer(question.id, { text: event.target.value, skipped: false })}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    if (isAnswered(question, answer) || !question.required) advance();
                  }}
                  className="min-h-20 w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            ) : (
              <div
                role={question.type === "multi" ? "group" : "radiogroup"}
                aria-labelledby={`${headingId}-q`}
                className="flex flex-col gap-1"
              >
                {(question.options ?? []).map((option, i) => (
                  <OptionRow
                    key={option.id}
                    index={i}
                    tabbable={i === tabIndexFor(question, answer)}
                    label={option.label}
                    description={option.description}
                    multi={question.type === "multi"}
                    checked={answer?.choices?.includes(option.id) ?? false}
                    disabled={disabled}
                    onToggle={() => toggle(question, option.id)}
                  />
                ))}
                {question.allowOther ? (
                  <OptionRow
                    index={question.options?.length ?? 0}
                    tabbable={(question.options?.length ?? 0) === tabIndexFor(question, answer)}
                    label="سایر"
                    multi={question.type === "multi"}
                    checked={answer?.choices?.includes(OTHER) ?? false}
                    disabled={disabled}
                    onToggle={() => toggle(question, OTHER)}
                  >
                    {answer?.choices?.includes(OTHER) ? (
                      <div className="px-2.5 pb-2.5 ps-10">
                        <input
                          data-slot="questionnaire-other"
                          disabled={disabled}
                          value={answer?.other ?? ""}
                          aria-label="پاسخ دیگر"
                          placeholder={question.placeholder ?? "مورد دلخواه خود را بنویسید…"}
                          onChange={(event) => setAnswer(question.id, { ...answer, other: event.target.value })}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                            event.preventDefault();
                            if (isAnswered(question, answer)) advance();
                          }}
                          className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </div>
                    ) : null}
                  </OptionRow>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </div>

      <footer className="flex items-center gap-2 border-t px-3 py-2">
        {step > 0 ? (
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => go(step - 1)}>
            <ArrowRightIcon className="size-3.5" />
            قبلی
          </Button>
        ) : null}
        <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex pointer-coarse:hidden">
          {!reviewing && question?.type !== "text" && totalChoices > 0 ? (
            <>
              <span>کلید</span>
              <KeyCap>{toPersianDigits(1)}</KeyCap>
              <span>تا</span>
              <KeyCap>{toPersianDigits(totalChoices)}</KeyCap>
              <span>برای انتخاب</span>
            </>
          ) : null}
        </span>
        <span className="flex-1" />
        {reviewing ? (
          <Button type="button" size="sm" disabled={disabled} onClick={() => onSubmit?.(answers)}>
            {submitLabel}
          </Button>
        ) : question ? (
          <>
            {!question.required ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                onClick={() => {
                  const nextAnswers: QuestionnaireAnswers = { ...answers, [question.id]: { skipped: true } };
                  setAnswer(question.id, { skipped: true });
                  if (singleQuestion) onSubmit?.(nextAnswers);
                  else go(step + 1);
                }}
              >
                رد کردن
              </Button>
            ) : null}
            <Button type="button" size="sm" disabled={disabled || !isAnswered(question, answer)} onClick={advance}>
              {singleQuestion ? submitLabel : step === total - 1 ? "بازبینی" : "بعدی"}
            </Button>
          </>
        ) : null}
      </footer>
    </section>
  );
}
