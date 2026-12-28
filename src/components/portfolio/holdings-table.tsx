import { AlertTriangleIcon, ClockIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatJalali, formatPercent, formatRial, formatToman } from "@/lib/format";
import type { portfolioOverview } from "@/lib/portfolio/overview";
import { formatQuantityFa, formatQuantityPlain } from "@/lib/quantity";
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

const holdingsColumns: DataTableColumn[] = [
  { id: "symbol", label: "نماد" },
  { id: "quantity", label: "تعداد", align: "end", cellClassName: "tabular-nums" },
  { id: "avgPrice", label: "میانگین خرید", align: "end", cellClassName: "tabular-nums" },
  { id: "breakEven", label: "قیمت سربه‌سر", align: "end", cellClassName: "tabular-nums text-muted-foreground" },
  { id: "price", label: "قیمت پایانی", align: "end", cellClassName: "tabular-nums" },
  { id: "value", label: "ارزش پس از کسر هزینه‌ی فروش", align: "end", cellClassName: "tabular-nums" },
  { id: "pnl", label: "سود و زیان", align: "end" },
  { id: "weight", label: "وزن", align: "end", cellClassName: "tabular-nums" },
];

export function HoldingsTable({ rows }: { rows: Row[] }) {
  const tableRows: DataTableRow[] = rows.map((row) => {
    const pnlRatio =
      row.unrealizedPnlRial !== null && row.costRial > 0n ? Number(row.unrealizedPnlRial) / Number(row.costRial) : null;
    return {
      id: row.insCode,
      cells: {
        symbol: (
          <>
            <div className="flex items-center gap-2">
              <span className="font-medium">{row.symbol}</span>
              <PriceFlag row={row} />
            </div>
            <div className="text-xs text-muted-foreground">
              {kindLabels[row.kind] ?? row.kind}
              {row.tradeDate && ` · ${formatJalali(row.tradeDate)}`}
            </div>
          </>
        ),
        quantity: formatQuantityFa(row.quantity, row.insCode),
        avgPrice: formatRial(row.avgPriceRial),
        breakEven: row.breakEvenRial === null ? "—" : formatRial(row.breakEvenRial),
        price: row.priceRial === null ? "—" : formatRial(row.priceRial),
        value: row.liquidationValueRial === null ? "—" : formatToman(row.liquidationValueRial),
        pnl: (
          <>
            <PnlText value={row.unrealizedPnlRial} />
            <div className="text-xs text-muted-foreground tabular-nums">{formatPercent(pnlRatio)}</div>
          </>
        ),
        weight: formatPercent(row.weight).replace("+", ""),
      },
      sortValues: {
        symbol: row.symbol,
        quantity: Number(formatQuantityPlain(row.quantity, row.insCode)),
        avgPrice: bigintSortValue(row.avgPriceRial),
        breakEven: bigintSortValue(row.breakEvenRial),
        price: bigintSortValue(row.priceRial),
        value: bigintSortValue(row.liquidationValueRial),
        pnl: bigintSortValue(row.unrealizedPnlRial),
        weight: row.weight,
      },
    };
  });

  return <DataTable storageKey="holdings" caption="دارایی‌ها" columns={holdingsColumns} rows={tableRows} />;
}
