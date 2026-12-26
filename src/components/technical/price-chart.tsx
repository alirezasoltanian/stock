"use client";

import { useEffect, useRef, useState } from "react";
import type { Candle } from "@/lib/technical/contracts";

export type Engine = "KLineChart" | "OpenAlgo";

async function mount(el: HTMLDivElement, engine: Engine, bars: Candle[], price: number) {
  const color = "#7c3aed";
  const first = bars[0];
  if (engine === "OpenAlgo") {
    const { createChart } = await import("openalgo-charts");
    const chart = createChart(el, { timezone: "Asia/Tehran" });
    chart.addSeries("candlestick").setData(bars.map((b) => ({ ...b, time: b.time / 1000 })));
    const level = chart.addPriceLine({ id: "level", price, color, lineWidth: 2, dashed: true });
    chart.fitContent();
    return {
      read: () => level.options().price,
      pick: (y: number) => chart.coordinateToPrice(y, 0),
      resize: () => chart.fitContent(),
      dispose: () => chart.destroy(),
    };
  }
  const { init, dispose, TooltipShowRule } = await import("klinecharts");
  const chart = init(el);
  if (!chart) throw new Error("chart");
  chart.setTimezone("Asia/Tehran");
  chart.setLocale("en-US");
  chart.setPriceVolumePrecision(0, 0);
  chart.setStyles({ candle: { tooltip: { showRule: TooltipShowRule.None } } });
  function fit() {
    chart?.resize();
    chart?.setOffsetRightDistance(14);
    chart?.setBarSpace(Math.max(4, (el.clientWidth - 88) / bars.length));
  }
  chart.applyNewData(bars.map((b) => ({ ...b, timestamp: b.time })));
  fit();
  chart.createOverlay({
    name: "horizontalStraightLine",
    id: "level",
    lock: true,
    points: [{ timestamp: first.time, value: price }],
    styles: { line: { color, size: 2 } },
  });
  return {
    read: () => chart.getOverlayById("level")?.points[0]?.value,
    pick(y: number) {
      const result = chart.convertFromPixel([{ x: 10, y }], { paneId: "candle_pane" });
      return Array.isArray(result) ? result[0]?.value : result.value;
    },
    resize: fit,
    dispose: () => dispose(el),
  };
}

export function PriceChart({
  engine,
  symbol = "فولاد",
  bars,
  price,
  onPick,
}: {
  engine: Engine;
  symbol?: string;
  bars: Candle[];
  price: number;
  onPick: (price: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("در حال رسم…");
  useEffect(() => {
    const container = host.current!;
    const el = document.createElement("div");
    el.style.cssText = "height:100%;width:100%;position:relative";
    container.append(el);
    let stopped = false;
    let cleanup: (() => void) | undefined;
    void mount(el, engine, bars, price)
      .then((chart) => {
        if (stopped) {
          chart.dispose();
          return;
        }
        const observer = new ResizeObserver(() => chart.resize());
        observer.observe(container);
        let start: PointerEvent | null = null;
        el.addEventListener("pointerdown", (e) => {
          start = e.isPrimary && e.button === 0 ? e : null;
        });
        el.addEventListener("pointercancel", () => {
          start = null;
        });
        el.addEventListener("pointerup", (e) => {
          if (
            !start ||
            e.pointerId !== start.pointerId ||
            Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 5
          )
            return;
          start = null;
          const value = chart.pick(e.clientY - el.getBoundingClientRect().top);
          if (value && value > 0) onPick(Math.round(value));
        });
        cleanup = () => {
          observer.disconnect();
          chart.dispose();
        };
        setMessage(chart.read() === price ? "" : "خط بازیابی نشد");
      })
      .catch(() => {
        if (!stopped) setMessage("خطا در رسم نمودار");
      });
    return () => {
      stopped = true;
      cleanup?.();
      el.remove();
    };
  }, [bars, price, engine, onPick]);
  return (
    <div className="relative overflow-hidden rounded-xl border bg-white" dir="ltr">
      <figure ref={host} aria-label={"نمودار کندلی " + symbol + " و خط قیمت"} className="h-72 sm:h-96" />
      {message && <span className="absolute inset-x-0 top-1/2 text-center text-sm text-slate-700">{message}</span>}
    </div>
  );
}
