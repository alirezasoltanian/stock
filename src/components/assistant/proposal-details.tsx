import Link from "next/link";
import type { ComponentProps } from "react";
import { z } from "zod";
import { formatNumberFa, formatToman } from "@/lib/format";

export function ChatLink({ href, children, title }: ComponentProps<"a">) {
  if (href?.startsWith("/") && !href.startsWith("//")) {
    return <Link href={href} title={title}>{children}</Link>;
  }
  return <a href={href} title={title} target="_blank" rel="noreferrer">{children}</a>;
}

const tradeInput = z.object({
  trades: z.array(z.object({
    symbol: z.string(),
    side: z.enum(["buy", "sell"]),
    quantity: z.number().positive(),
    priceRial: z.number().int().positive(),
  })),
});

const qtyFa = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 8 });

export function TradeAmounts({ input }: { input: unknown }) {
  const parsed = tradeInput.safeParse(input);
  if (!parsed.success) return null;
  const { trades } = parsed.data;
  return trades.map(({ symbol, side, quantity, priceRial }, index) => {
    const grossRial = Number.isInteger(quantity)
      ? BigInt(quantity) * BigInt(priceRial)
      : BigInt(Math.round(quantity * priceRial));
    const unitLabel = Number.isInteger(quantity) ? "سهم" : "واحد";
    return (
      <div key={index} className="grid gap-1">
        {trades.length > 1 && <span>{side === "buy" ? "خرید" : "فروش"} {qtyFa.format(quantity)} {unitLabel} {symbol}</span>}
        <span className="text-xs text-muted-foreground">هر {unitLabel} {formatNumberFa(priceRial)} ریال</span>
        <span>مبلغ ناخالص {formatToman(grossRial)}</span>
      </div>
    );
  });
}
