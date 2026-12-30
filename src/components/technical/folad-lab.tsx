"use client";

import { registerWatch } from "@/app/(app)/technical/actions";
import { ScenarioFields } from "./scenario-fields";
import { useActionState, useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type Scenario } from "@/lib/technical/contracts";
import { example, folad } from "@/lib/technical/folad";
import { replay } from "@/lib/technical/replay";
import { PriceChart, type Engine } from "./price-chart";

const labels = {
  warming: "حجم مبنا هنوز آماده نیست",
  waiting: "در انتظار شکست",
  active: "ورود معتبر",
  outside: "خارج از محدوده",
  invalidated: "باطل شده",
};
const fmt = (n: number | null) => n?.toLocaleString("fa-IR", { maximumFractionDigits: 2 }) ?? "—";
const date = (time: number) => new Date(time).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });

export function FoladLab() {
  const [engine, setEngine] = useState<Engine>("KLineChart");
  const [rule, setRule] = useState<Scenario>(example);
  const [index, setIndex] = useState(26);
  const [notice, setNotice] = useState("");
  const bars = useMemo(() => folad.bars.slice(0, index + 1), [index]);
  const rows = useMemo(() => replay({ ...folad, bars }, rule), [bars, rule]);
  const row = rows[index];
  const level = rule.line.anchor.price;
  const apply = useCallback((price: number, pct?: number) => {
    setRule((prev) => ({
      ...prev,
      line: { ...prev.line, revision: prev.line.revision + 1, anchor: { ...prev.line.anchor, price } },
      distance: { unit: "percent", value: pct ?? prev.distance.value },
    }));
    setNotice("قانون روی تاریخچه بازپخش شد");
  }, []);
  const [message, action, pending] = useActionState(registerWatch, "");
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>فولاد · {date(row.bar.time)}</strong>
          <div className="flex gap-1" dir="ltr">
            {(["KLineChart", "OpenAlgo"] as const).map((name) => (
              <Button
                key={name}
                size="sm"
                aria-pressed={name === engine}
                variant={name === engine ? "default" : "outline"}
                onClick={() => setEngine(name)}
              >
                {name}
              </Button>
            ))}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["پایانی (ریال)", row.bar.close],
            ["میانگین ۱۰ روز", row.sma],
            ["RSI (۱۴)", row.rsi],
            ["حجم به میانگین", row.volumeMean ? row.bar.volume / row.volumeMean : null],
          ].map(([label, n]) => (
            <div key={label} className="rounded-xl bg-muted/50 p-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-semibold tabular-nums">{fmt(n as number | null)}</dd>
            </div>
          ))}
        </dl>
        <PriceChart engine={engine} bars={bars} price={level} onPick={apply} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="outline" disabled={!index} onClick={() => setIndex(index - 1)}>
            جلسهٔ قبل
          </Button>
          <span className="text-sm">
            جلسهٔ {fmt(index + 1)} از {fmt(folad.bars.length)}
          </span>
          <Button disabled={index === folad.bars.length - 1} onClick={() => setIndex(index + 1)}>
            جلسهٔ بعد
          </Button>
        </div>
        <p className="text-xs leading-6 text-muted-foreground">
          برای جابه‌جایی خط بنفش، روی قیمت دلخواه در نمودار بزنید یا مقاومت را عددی وارد کنید. تغییر قانون از ابتدای
          نمونه اعمال می‌شود.
        </p>
      </section>
      <aside className="space-y-4 rounded-2xl border bg-card p-4 text-sm">
        <h2 className="font-bold">پایش شکست مقاومت</h2>
        <div aria-live="polite" className="space-y-1 rounded-xl bg-muted/60 p-3 leading-6">
          <strong className={row.status === "active" ? "text-emerald-700 dark:text-emerald-400" : ""}>
            {labels[row.status]}
          </strong>
          <p>
            بالاتر از {fmt(level)} تا {fmt(row.cap)} ریال
          </p>
          <p>{row.triggeredAt ? "آخرین شکست معتبر در " + date(row.triggeredAt) : "هنوز شکست معتبری ثبت نشده"}</p>
          {row.crossed && !row.fired && <p>حجم شکست کافی نبود.</p>}
        </div>
        <p className="leading-6">
          پایانی باید از مقاومت عبور کند و حجم همان روز بیشتر از میانگین ۲۰ جلسهٔ قبل باشد. بازگشت به مقاومت یا پایین‌تر
          سیگنال را باطل می‌کند.
        </p>
        <dl className="space-y-1 text-xs text-muted-foreground">
          <div className="flex justify-between">
            <dt>حجم امروز</dt>
            <dd>{fmt(row.bar.volume)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>میانگین حجم</dt>
            <dd>{fmt(row.volumeMean)}</dd>
          </div>
        </dl>
        <form
          key={level + "-" + rule.distance.value}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            apply(Number(data.get("level")), Number(data.get("distance")));
          }}
        >
          <label htmlFor="resistance" className="grid gap-1">
            مقاومت (ریال)
            <Input
              id="resistance"
              name="level"
              type="number"
              dir="ltr"
              required
              min={1}
              max={Number.MAX_SAFE_INTEGER}
              defaultValue={level}
            />
          </label>
          <label htmlFor="margin" className="grid gap-1">
            فاصلهٔ مجاز (درصد)
            <Input
              id="margin"
              name="distance"
              type="number"
              dir="ltr"
              required
              min={0}
              step="0.01"
              max={100}
              defaultValue={rule.distance.value}
            />
          </label>
          <Button type="submit" className="w-full">
            اعمال روی تاریخچه
          </Button>
        </form>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              setRule(example);
              setIndex(26);
              setNotice("");
            }}
          >
            بازنشانی نمونه
          </Button>
        </div>
        <form action={action} className="space-y-2 text-sm">
          <p>
            پایش از جلسهٔ بعد با پایانی خام فولاد، شکست بالای {fmt(level)} ریال، فاصلهٔ {fmt(rule.distance.value)}٪ و
            حجم بیشتر از میانگین ۲۰ جلسهٔ قبل. بازگشت و شکست مجدد مجاز است.
          </p>
          <input type="hidden" name="basis" value="raw-close" />
          <input type="hidden" name="symbol" value="فولاد" />
          <input type="hidden" name="percent" value="0" />
          <input type="hidden" name="thesis" value="شکست مقاومت فولاد" />
          <input type="hidden" name="breakout" value={level} />
          <input type="hidden" name="distance" value={rule.distance.value} />
          <input type="hidden" name="volume" value="1" />
          <input type="hidden" name="rearm" value="1" />
          <input type="hidden" name="reenter" value="1" />
          <ScenarioFields options={[]} folad />
          <Button type="submit" disabled={pending}>
            ثبت پایش شکست فولاد
          </Button>
          <output>{message}</output>
        </form>
        <output className="text-xs text-muted-foreground">{notice}</output>
      </aside>
    </div>
  );
}
