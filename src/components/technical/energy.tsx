"use client";
import { parseLevels } from "@/lib/technical/levels";
import { Checkbox } from "@/components/ui/checkbox";
import { useCallback, useActionState, useState, useTransition } from "react";
import { ScenarioFields, type RevisionOption } from "./scenario-fields";
import { PriceChart } from "./price-chart";
import { previewAdjusted, registerWatch } from "@/app/(app)/technical/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { step, top } from "@/lib/technical/support";

const rule = { supports: [39922, 33541, 25536], percent: 3 };
const prices = [48950, 40800, 40300, 38700, 34100, 32000, 26000];
const fa = (v: number) => v.toLocaleString("fa-IR");

export function Energy() {
  const [index, setIndex] = useState(0);
  const result = prices
    .slice(0, index + 1)
    .reduce<ReturnType<typeof step>>((prev, p) => step(rule, p, prev.states), step(rule, prices[0]));
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <h2 className="font-bold">انرژی · شبیه‌سازی نزدیک شدن به حمایت</h2>
      <p className="text-muted-foreground">
        سطوح تصویر تعدیل‌شده با مقاومت {fa(62061)} و فاصلهٔ فرضی ۳٪. بعد از قیمت تصویر، همهٔ قیمت‌ها فرضی‌اند. این تمرین
        اعلان واقعی نمی‌فرستد.
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        {rule.supports.map((support, i) => (
          <div key={support} className="rounded-xl bg-muted/60 p-3">
            <strong>
              {fa(support)} تا {fa(top(support, 3))}
            </strong>
            <p className={result.states[i] === "near" ? "text-emerald-700 dark:text-emerald-400" : ""}>
              {{ near: "در محدودهٔ بررسی", broken: "حمایت شکسته", waiting: "در انتظار" }[result.states[i]]}
            </p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <strong>قیمت {fa(prices[index])} ریال</strong>
        <Button disabled={index === prices.length - 1} onClick={() => setIndex(index + 1)}>
          گام بعدی انرژی
        </Button>
        <Button variant="outline" onClick={() => setIndex(0)}>
          از ابتدا
        </Button>
        <output>{result.changes.join(" · ") || "بدون هشدار تازه"}</output>
      </div>
    </section>
  );
}
export function WatchForm({ options }: { options: RevisionOption[] }) {
  const [adjusted, setAdjusted] = useState(true);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button aria-pressed={adjusted} variant={adjusted ? "default" : "outline"} onClick={() => setAdjusted(true)}>
          تعدیل‌شده
        </Button>
        <Button aria-pressed={!adjusted} variant={!adjusted ? "default" : "outline"} onClick={() => setAdjusted(false)}>
          پایانی خام
        </Button>
      </div>
      {adjusted ? <AdjustedForm options={options} /> : <RawForm options={options} />}
    </div>
  );
}
function AdjustedForm({ options }: { options: RevisionOption[] }) {
  const [symbol, setSymbol] = useState("انرژی");
  const [data, setData] = useState<Awaited<ReturnType<typeof previewAdjusted>> | { error: string; bars?: never }>();
  const [loading, start] = useTransition();
  const [message, action, pending] = useActionState(registerWatch, "");
  return (
    <div className="space-y-3">
      <p>
        سود نقدی و تغییر سرمایه فقط با ضریب تأییدشده اعمال می‌شوند. قیمت امروز روی مقیاس آخرین جلسه است. حمایت‌ها بعد از
        رویداد جدید با همان ضریب جابه‌جا می‌شوند.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label htmlFor="adjust-symbol">
          نماد برای تعدیل
          <Input
            id="adjust-symbol"
            value={symbol}
            maxLength={45}
            onChange={(e) => {
              setSymbol(e.target.value);
              setData(undefined);
            }}
            disabled={loading || pending}
          />
        </label>
        <Button
          disabled={loading || pending || !symbol.trim()}
          onClick={() =>
            start(async () => {
              setData(undefined);
              try {
                const response = await previewAdjusted(symbol);
                setData(response);
              } catch {
                setData({ error: "دریافت ناموفق بود" });
              }
            })
          }
        >
          {loading ? "در حال دریافت…" : "دریافت و بررسی تاریخچه"}
        </Button>
      </div>
      {data?.error && <output>{data.error}</output>}
      {data?.bars && (
        <form key={data.stamp} action={action} className="space-y-3">
          <input type="hidden" name="basis" value="adjusted-close" />
          <input type="hidden" name="symbol" value={data.symbol} />
          <input type="hidden" name="stamp" value={data.stamp} />
          <input type="hidden" name="code" value={data.code} />
          <input type="hidden" name="day" value={data.day} />
          <input type="hidden" name="price" value={data.price} />
          <strong>
            {data.symbol} · آخرین جلسهٔ ثبت‌شده {data.day} · {fa(data.price)} ریال
          </strong>
          <LevelsEditor data={data} />
          <ScenarioFields options={options.filter((o) => o.symbol === data.symbol)} />
          <label htmlFor="adj-distance">
            فاصله از بالا (درصد)
            <Input id="adj-distance" required name="percent" defaultValue="3" />
          </label>
          <label htmlFor="adj-note">
            یادداشت پایش
            <Input id="adj-note" name="thesis" maxLength={300} defaultValue="انتظار اصلاح تا حمایت‌ها" />
          </label>
          <p>بررسی پایانی در ۱۳:۱۵ و ۱۸:۱۵ تهران انجام می‌شود. ثبت اولیه اعلان گذشته نمی‌فرستد.</p>
          <Button type="submit" variant="outline" name="mode" value="proposal" disabled={pending}>
            پیشنهاد برای تأیید در وب یا بله
          </Button>
          <Button type="submit" disabled={pending}>
            تأیید سطح‌ها و ثبت پایش تعدیل‌شده
          </Button>
          <output className="mx-3">{message}</output>
        </form>
      )}
    </div>
  );
}
type Preview = Extract<Awaited<ReturnType<typeof previewAdjusted>>, { bars: unknown }>;
function LevelsEditor({ data }: { data?: Preview }) {
  const [rows, setRows] = useState(() => (data?.symbol === "انرژی" ? rule.supports.map(String) : [""]));
  const [active, select] = useState(0);
  const [margins, setMargins] = useState<string[]>([]);
  const change = useCallback(
    (index: number, value: string) => setRows((old) => old.map((v, i) => (i === index ? value : v))),
    [],
  );
  const pick = useCallback((price: number) => change(active, String(price)), [active, change]);
  const parsed = parseLevels(rows);
  const selected = parseLevels([rows[active]]);
  return (
    <div className="space-y-2">
      {data && (
        <>
          <PriceChart
            engine="KLineChart"
            bars={data.bars}
            price={selected?.[0] ?? data.price}
            onPick={pick}
            symbol={data.symbol}
          />
          <p>
            با انتخاب نقطه روی نمودار، قیمت ردیف {fa(active + 1)} تغییر می‌کند. خط بنفش قیمت این ردیف یا در صورت خالی
            بودن، آخرین پایانی است.
          </p>
        </>
      )}
      {rows.map((row, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          <label htmlFor={i ? "level-" + i : "watch-levels"}>
            حمایت {fa(i + 1)} (ریال)
            <Input
              name="levels"
              required
              id={i ? "level-" + i : "watch-levels"}
              dir="ltr"
              value={row}
              onFocus={() => select(i)}
              onChange={(e) => change(i, e.target.value)}
              pattern="[0-9۰-۹٠-٩,٬]+"
            />
          </label>
          <label htmlFor={"margin-" + i}>
            فاصلهٔ اختصاصی ٪
            <Input
              id={"margin-" + i}
              name="margin"
              dir="ltr"
              placeholder="فاصلهٔ عمومی"
              value={margins[i] ?? ""}
              onChange={(e) => {
                const values = [...margins];
                values[i] = e.target.value;
                setMargins(values);
              }}
            />
          </label>
          {data && (
            <Button
              type="button"
              aria-pressed={i === active}
              variant={i === active ? "default" : "outline"}
              onClick={() => select(i)}
            >
              روی نمودار
            </Button>
          )}
          {rows.length > 1 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setRows(rows.filter((_, j) => i !== j));
                setMargins(margins.filter((_, j) => i !== j));
                select(0);
              }}
            >
              حذف ردیف {fa(i + 1)}
            </Button>
          )}
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={rows.length >= 10}
        onClick={() => {
          select(rows.length);
          setRows([...rows, ""]);
        }}
      >
        افزودن حمایت
      </Button>
      <p aria-live="polite">
        {parsed ? "سطوح نهایی به ریال · " + parsed.map(fa).join(" / ") : "هر ردیف یک قیمت صحیح و یکتا، مثلاً ۳۹٬۹۲۲"}
      </p>
      {data && (
        <label key={JSON.stringify(rows)} className="flex gap-2 items-center">
          <Checkbox required name="confirmedDay" value={data.day} />
          سطوح را با قیمت تعدیل‌شدهٔ جلسهٔ {data.day} تطبیق دادم. اعداد تصویر انرژی مربوط به زمان تصویرند.
        </label>
      )}
    </div>
  );
}
function RawForm({ options }: { options: RevisionOption[] }) {
  const [message, action, pending] = useActionState(registerWatch, "");
  const [onlyBreakout, setOnlyBreakout] = useState(false);
  return (
    <form action={action} className="space-y-3">
      <p>
        قیمت پایانی خام در روزهای شنبه تا چهارشنبه ساعت ۱۳:۱۵ و ۱۸:۱۵ تهران بررسی می‌شود. در صورت ورود از بالا یا شکست،
        رویداد در صفحه ثبت و برای حساب متصل بله ارسال می‌شود. نزدیکی به حمایت سیگنال خرید نیست.
      </p>
      <p className="font-medium text-amber-700 dark:text-amber-400">
        سطوح تصویر تعدیل‌شده را بدون تطبیق با نمودار خام ثبت نکنید.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label htmlFor="watch-symbol">
          نماد
          <Input id="watch-symbol" name="symbol" required placeholder="نام دقیق نماد" />
        </label>
        <Button
          type="button"
          variant="outline"
          aria-pressed={onlyBreakout}
          onClick={() => setOnlyBreakout(!onlyBreakout)}
        >
          {onlyBreakout ? "افزودن پایش حمایت" : "فقط شکست، بدون حمایت"}
        </Button>
        {!onlyBreakout && <LevelsEditor />}
        <ScenarioFields options={options} onlyBreakout={onlyBreakout} />
        {onlyBreakout ? (
          <input type="hidden" name="percent" value="0" />
        ) : (
          <label htmlFor="watch-percent">
            فاصله از بالای حمایت (درصد)
            <Input id="watch-percent" name="percent" required defaultValue="3" />
          </label>
        )}
        <label htmlFor="watch-thesis">
          دلیل پایش
          <Input id="watch-thesis" name="thesis" maxLength={300} placeholder="منتظر اصلاح تا حمایت هستم" />
        </label>
      </div>
      <input type="hidden" name="basis" value="raw-close" />
      <Button type="submit" variant="outline" name="mode" value="proposal" disabled={pending}>
        پیشنهاد برای تأیید در وب یا بله
      </Button>
      <Button type="submit" disabled={pending}>
        {pending ? "در حال ثبت…" : "تأیید قیمت خام و ثبت پایش"}
      </Button>
      <output className="mx-3">{message}</output>
    </form>
  );
}
