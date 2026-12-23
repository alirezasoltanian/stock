"use client";

import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { formatJalali, formatPercent } from "@/lib/format";
import type { comparisonSeries } from "@/lib/portfolio/comparison";

function dateLabel(time: number) {
  return formatJalali(new Date(time).toISOString().slice(0, 10));
}

const config = {
  portfolio: { label: "پورتفولیو", color: "#3478ed" },
  index: { label: "شاخص کل", color: "#cf650d" },
  usdt: { label: "تتر", color: "#099363" },
} satisfies ChartConfig;

export function PerformanceChart({ data }: { data: ReturnType<typeof comparisonSeries> }) {
  return (
    <ChartContainer config={config} className="aspect-auto h-72 w-full" dir="ltr">
      <LineChart data={data} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="time"
          type="number"
          domain={["dataMin", "dataMax"]}
          ticks={data.map((day) => day.time)}
          tickFormatter={(time: number) => dateLabel(time).slice(5)}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={16}
        />
        <YAxis
          orientation="right"
          tickLine={false}
          axisLine={false}
          width={64}
          tickFormatter={(value: number) => formatPercent(value)}
        />
        <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeDasharray="5 4" />
        <ChartTooltip content={<ChartTooltipContent
          labelFormatter={(_, payload) => dateLabel(payload[0].payload.time)}
          formatter={(value, name) => `${config[name as keyof typeof config]?.label}: ${formatPercent(Number(value))}`}
        />} />
        <ChartLegend content={<ChartLegendContent />} />
        {(Object.keys(config) as (keyof typeof config)[]).map((key) => (
          <Line
            key={key}
            dataKey={key}
            type="linear"
            stroke={`var(--color-${key})`}
            strokeWidth={key === "portfolio" ? 3 : 2}
            dot={data.length <= 14 ? { r: 3 } : false}
            connectNulls={false}
          />
        ))}
      </LineChart>
    </ChartContainer>
  );
}
