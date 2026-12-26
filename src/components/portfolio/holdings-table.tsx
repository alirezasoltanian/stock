import { AlertTriangleIcon, ClockIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatJalali, formatPercent, formatRial, formatToman } from "@/lib/format";
import type { portfolioOverview } from "@/lib/portfolio/overview";
import { formatQuantityFa } from "@/lib/quantity";
import { cn } from "@/lib/utils";

type Row = Awaited<ReturnType<typeof portfolioOverview>>["rows"][number];

const kindLabels: Record<string, string> = {
  stock: "سهم",
  right: "حق تقدم",
  etf_equity: "صندوق سهامی",
  etf_mixed: "صندوق مختلط",
  etf_fixed_income: "صندوق درآمد ثابت",
  etf_commodity: "صندوق کالایی",
  option: "اختیار معامله",
  bond: "اوراق",
  crypto: "رمزارز",
  other: "سایر",
};

export function PnlText({ value, className }: { value: bigint | null; className?: string }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn("tabular-nums", value > 0n && "text-emerald-600 dark:text-emerald-400", value < 0n && "text-red-600 dark:text-red-400", className)}>
      {formatToman(value)}
    </span>
  );
}

function PriceFlag({ row }: { row: Row }) {
  if (row.priceRial === null) return <Badge variant="destructive">بی‌قیمت</Badge>;
  if (row.stale)
    return (
      <Tooltip>
        <TooltipTrigger render={<ClockIcon className="size-3.5 text-amber-600" aria-label="قیمت قدیمی" />} />
        <TooltipContent>منبع قیمت در دسترس نبود؛ آخرین قیمت ذخیره‌شده نمایش داده می‌شود.</TooltipContent>
      </Tooltip>
    );
  if (!row.verified)
    return (
      <Tooltip>
        <TooltipTrigger render={<AlertTriangleIcon className="size-3.5 text-amber-600" aria-label="قیمت تأییدنشده" />} />
        <TooltipContent>قیمت دیروز TSETMC با پایانی ثبت‌شده‌ی ما نمی‌خواند. ممکن است مجمع یا افزایش سرمایه بوده باشد.</TooltipContent>
      </Tooltip>
    );
  return null;
}

export function HoldingsTable({ rows }: { rows: Row[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>نماد</TableHead>
          <TableHead className="text-end">تعداد</TableHead>
          <TableHead className="text-end">میانگین خرید</TableHead>
          <TableHead className="text-end">قیمت سربه‌سر</TableHead>
          <TableHead className="text-end">قیمت پایانی</TableHead>
          <TableHead className="text-end">ارزش پس از کسر هزینه‌ی فروش</TableHead>
          <TableHead className="text-end">سود و زیان</TableHead>
          <TableHead className="text-end">وزن</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const pnlRatio =
            row.unrealizedPnlRial !== null && row.costRial > 0n ? Number(row.unrealizedPnlRial) / Number(row.costRial) : null;
          return (
            <TableRow key={row.insCode}>
              <TableCell>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{row.symbol}</span>
                  <PriceFlag row={row} />
                </div>
                <div className="text-xs text-muted-foreground">
                  {kindLabels[row.kind] ?? row.kind}
                  {row.tradeDate && ` · ${formatJalali(row.tradeDate)}`}
                </div>
              </TableCell>
              <TableCell className="text-end tabular-nums">{formatQuantityFa(row.quantity, row.insCode)}</TableCell>
              <TableCell className="text-end tabular-nums">{formatRial(row.avgPriceRial)}</TableCell>
              <TableCell className="text-end tabular-nums text-muted-foreground">{row.breakEvenRial === null ? "—" : formatRial(row.breakEvenRial)}</TableCell>
              <TableCell className="text-end tabular-nums">{row.priceRial === null ? "—" : formatRial(row.priceRial)}</TableCell>
              <TableCell className="text-end tabular-nums">{row.liquidationValueRial === null ? "—" : formatToman(row.liquidationValueRial)}</TableCell>
              <TableCell className="text-end">
                <PnlText value={row.unrealizedPnlRial} />
                <div className="text-xs text-muted-foreground tabular-nums">{formatPercent(pnlRatio)}</div>
              </TableCell>
              <TableCell className="text-end tabular-nums">{formatPercent(row.weight).replace("+", "")}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
