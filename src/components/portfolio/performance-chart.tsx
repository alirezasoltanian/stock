"use client";

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { formatPercent } from "@/lib/format";

export type ChartPoint = { label: string; portfolio: number | null; index: number | null; usdt: number | null };

const config = {
  portfolio: { label: "پورتفولیو", color: "var(--chart-1)" },
  index: { label: "شاخص کل", color: "var(--chart-2)" },
  usdt: { label: "تتر", color: "var(--chart-4)" },
} satisfies ChartConfig;

export function PerformanceChart({ data }: { data: ChartPoint[] }) {
  return (
    <ChartContainer config={config} className="aspect-auto h-72 w-full" dir="ltr">
      <LineChart data={data} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} reversed />
        <YAxis
          orientation="right"
          tickLine={false}
          axisLine={false}
          width={64}
          tickFormatter={(value: number) => formatPercent(value)}
        />
        <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => `${config[name as keyof typeof config]?.label}: ${formatPercent(Number(value))}`} />} />
        <ChartLegend content={<ChartLegendContent />} />
        {(Object.keys(config) as (keyof typeof config)[]).map((key) => (
          <Line key={key} dataKey={key} type="monotone" stroke={`var(--color-${key})`} strokeWidth={2} dot={data.length < 3} connectNulls />
        ))}
      </LineChart>
    </ChartContainer>
  );
}
