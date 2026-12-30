"use client";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

export type RevisionOption = { id: string; symbol: string; description: string };
export function ScenarioFields({
  options,
  folad = false,
  onlyBreakout = false,
}: {
  options: RevisionOption[];
  folad?: boolean;
  onlyBreakout?: boolean;
}) {
  const prefix = useId();
  const [previous, setPrevious] = useState("");
  const [enabled, setEnabled] = useState(folad);
  return (
    <div className="space-y-3 rounded-xl border p-3">
      {!folad && !onlyBreakout && (
        <>
          <div className="flex flex-wrap gap-3">
            <label htmlFor={prefix + "-recover"}>
              <Checkbox id={prefix + "-recover"} name="recover" /> بازیابی حمایت شکسته با برگشت به سطح
            </label>
            <label htmlFor={prefix + "-resistance"}>
              مقاومت پیش رو (ریال)
              <Input id={prefix + "-resistance"} name="resistance" dir="ltr" />
            </label>
          </div>
          <Button type="button" variant="outline" aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>
            {enabled ? "حذف شرط شکست" : "افزودن شرط شکست"}
          </Button>
        </>
      )}
      {(enabled || onlyBreakout) && (
        <>
          {!folad && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label htmlFor={prefix + "-breakout"}>
                سطح شکست (ریال)
                <Input id={prefix + "-breakout"} required name="breakout" dir="ltr" />
              </label>
              <label htmlFor={prefix + "-distance"}>
                فاصلهٔ مجاز ورود (درصد یا ریال)
                <Input id={prefix + "-distance"} required name="distance" dir="ltr" />
              </label>
              <label htmlFor={prefix + "-rial"}>
                <Checkbox id={prefix + "-rial"} name="rial" /> فاصله به ریال
              </label>
              <label htmlFor={prefix + "-down"}>
                <Checkbox id={prefix + "-down"} name="down" /> شکست نزولی
              </label>
              <label htmlFor={prefix + "-volume"}>
                <Checkbox id={prefix + "-volume"} name="volume" /> حجم شکست بالاتر از میانگین ۲۰ جلسهٔ قبل
              </label>
              <label htmlFor={prefix + "-reenter"}>
                <Checkbox id={prefix + "-reenter"} name="reenter" /> اجازهٔ بازگشت به محدودهٔ ورود
              </label>
              <label htmlFor={prefix + "-rearm"}>
                <Checkbox id={prefix + "-rearm"} name="rearm" /> پایش شکست بعدی پس از ابطال یا انقضا
              </label>
              <label htmlFor={prefix + "-confirm"}>
                تعداد جلسات تأیید
                <Input id={prefix + "-confirm"} name="confirm" type="number" min={1} max={50} defaultValue="1" />
              </label>
            </div>
          )}
          <label htmlFor={prefix + "-ttl"}>
            مهلت ورود از جلسهٔ تأیید (خالی یعنی بدون محدودیت)
            <Input id={prefix + "-ttl"} name="ttl" type="number" min={1} max={1000} />
          </label>
          <label htmlFor={prefix + "-entryVolume"}>
            <Checkbox id={prefix + "-entryVolume"} name="entryVolume" /> اعتبار ورود مشروط به حجم بالاتر از میانگین ۲۰
            جلسه
          </label>
          <details>
            <summary>شرط‌های ترکیبی پیشرفته</summary>
            <p>
              قواعد JSON با all یا any. شرط ورود سفارشی جای شرط حجم ورود را می‌گیرد. ابطال پیش‌فرض برگشت به سطح شکست یا
              عبور از آن است.
            </p>
            <label htmlFor={prefix + "-entry"}>
              شرط ورود
              <Input
                id={prefix + "-entry"}
                dir="ltr"
                name="entry"
                maxLength={3000}
                placeholder='{"mode":"all","tests":[{"op":"gt","level":4500}]}'
              />
            </label>
            <label htmlFor={prefix + "-invalidate"}>
              شرط ابطال
              <Input
                id={prefix + "-invalidate"}
                dir="ltr"
                name="invalidate"
                maxLength={3000}
                placeholder='{"mode":"any","tests":[{"op":"lte","level":4400}]}'
              />
            </label>
          </details>
        </>
      )}
      <label htmlFor={prefix + "-until"}>
        اعتبار تا روز میلادی (اختیاری)
        <Input id={prefix + "-until"} type="date" name="until" dir="ltr" />
      </label>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <input type="hidden" name="previous" value={previous} />
          <Button type="button" variant={!previous ? "default" : "outline"} onClick={() => setPrevious("")}>
            سناریوی مستقل
          </Button>
          {options.map((o) => (
            <Button
              type="button"
              key={o.id}
              variant={previous === o.id ? "default" : "outline"}
              onClick={() => setPrevious(o.id)}
            >
              نسخهٔ جدید {o.symbol} · {o.description}
            </Button>
          ))}
          {previous && (
            <label htmlFor={prefix + "-change"}>
              با ثبت، نسخهٔ قبلی بایگانی می‌شود. دلیل تغییر
              <Input id={prefix + "-change"} name="change" required maxLength={300} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
