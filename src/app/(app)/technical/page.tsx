import { FoladLab } from "@/components/technical/folad-lab";
import { Suspense } from "react";
import { Energy } from "@/components/technical/energy";
import { WatchPanel, WatchPanelSkeleton } from "@/components/technical/watch-panel";

export default function TechnicalPage() {
  return (
    <main className="mx-auto w-full max-w-6xl space-y-4 p-4 md:p-6">
      <h1 className="text-xl font-bold">تحلیل تکنیکال و پایش</h1>
      <Energy />
      <Suspense fallback={<WatchPanelSkeleton />}>
        <WatchPanel />
      </Suspense>
      <header>
        <h2 className="text-xl font-bold">تحلیل تکنیکال فولاد</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          بازپخش آزمایشی ۳۰ جلسهٔ روزانه با قیمت پایانی خام · بدون دادهٔ زنده یا ارسال پیام
        </p>
      </header>
      <FoladLab />
    </main>
  );
}
