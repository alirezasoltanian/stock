"use client";
import { useActionState, useState, useTransition } from "react";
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
export function WatchForm() {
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
      {adjusted ? <AdjustedForm /> : <RawForm />}
    </div>
  );
}
function AdjustedForm() {
  const [symbol, setSymbol] = useState("انرژی");
  const [data, setData] = useState<Awaited<ReturnType<typeof previewAdjusted>> | { error: string; bars?: never }>();
  const [loading, start] = useTransition();
  const [message, action, pending] = useActionState(registerWatch, "");
  const [level, setLevel] = useState(rule.supports[0]);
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
                if (response.price) setLevel(response.symbol === "انرژی" ? rule.supports[0] : response.price);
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
          <PriceChart engine="KLineChart" bars={data.bars} price={level} onPick={setLevel} symbol={data.symbol} />
          <p>
            خط بنفش برای مقایسه است. سطح‌های نهایی را در کادر پایین با فاصله وارد کنید. سطوح تصویر انرژی مربوط به زمان
            تصویرند؛ پیش از تأیید با مقیاس این نمودار تطبیق دهید.
          </p>
          <label htmlFor="adj-levels">
            حمایت‌های تعدیل‌شده (ریال)
            <Input
              required
              id="adj-levels"
              dir="ltr"
              name="levels"
              defaultValue={data.symbol === "انرژی" ? rule.supports.join(" ") : ""}
            />
          </label>
          <label htmlFor="adj-distance">
            فاصله از بالا (درصد)
            <Input id="adj-distance" required name="percent" defaultValue="3" />
          </label>
          <label htmlFor="adj-note">
            یادداشت پایش
            <Input id="adj-note" name="thesis" maxLength={300} defaultValue="انتظار اصلاح تا حمایت‌ها" />
          </label>
          <p>بررسی پایانی در ۱۳:۱۵ و ۱۸:۱۵ تهران انجام می‌شود. ثبت اولیه اعلان گذشته نمی‌فرستد.</p>
          <Button type="submit" disabled={pending}>
            تأیید سطح‌ها و ثبت پایش تعدیل‌شده
          </Button>
          <output className="mx-3">{message}</output>
        </form>
      )}
    </div>
  );
}
function RawForm() {
  const [message, action, pending] = useActionState(registerWatch, "");
  return (
    <form action={action} className="space-y-3">
      <p>
        قیمت پایانی خام در روزهای شنبه تا چهارشنبه ساعت ۱۳:۱۵ و ۱۸:۱۵ تهران بررسی می‌شود. در صورت ورود از بالا یا شکست،
        رویداد در صفحه ثبت و برای حساب متصل بله ارسال می‌شود. نزدیکی به حمایت سیگنال خرید نیست.
      </p>
      <p className="font-medium text-amber-700 dark:text-amber-400">
        سطوح تصویر تعدیل‌شده را بدون تطبیق با نمودار خام ثبت نکنید. بین قیمت‌ها فاصله بگذارید.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label htmlFor="watch-symbol">
          نماد
          <Input id="watch-symbol" name="symbol" required placeholder="نام دقیق نماد" />
        </label>
        <label htmlFor="watch-levels">
          حمایت‌ها به ریال خام
          <Input dir="ltr" id="watch-levels" name="levels" required placeholder="4500 4200" />
        </label>
        <label htmlFor="watch-percent">
          فاصله از بالای حمایت (درصد)
          <Input id="watch-percent" name="percent" required defaultValue="3" />
        </label>
        <label htmlFor="watch-thesis">
          دلیل پایش
          <Input id="watch-thesis" name="thesis" maxLength={300} placeholder="منتظر اصلاح تا حمایت هستم" />
        </label>
      </div>
      <Button type="submit" name="basis" value="raw-close" disabled={pending}>
        {pending ? "در حال ثبت…" : "تأیید قیمت خام و ثبت پایش"}
      </Button>
      <output className="mx-3">{message}</output>
    </form>
  );
}
