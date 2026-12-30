import { notFound } from "next/navigation";
import { z } from "zod";

import { PickRowControls, PostPicksPromoteForm } from "@/components/channels/channel-picks-controls";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { Skeleton } from "@/components/ui/skeleton";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { ITEM_KIND_LABELS } from "@/lib/channels/engine";
import {
  PICK_STANCE_LABELS,
  PICK_VERDICT_LABELS,
  type PickCheckpoint,
  type PickVerdict,
} from "@/lib/channels/picks-engine";
import { telegramPostLink } from "@/lib/channels/post-links";
import { getChannelPostDetail } from "@/lib/channels/service";
import { formatNumberFa, formatRial } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";

function verdictVariant(verdict: PickVerdict): "default" | "secondary" | "destructive" | "outline" {
  if (verdict === "strong_win") return "default";
  if (verdict === "market_ride" || verdict === "defensive") return "secondary";
  if (verdict === "loss") return "destructive";
  return "outline";
}

function formatSignedPercent(value: number | null): string {
  if (value === null) return "—";
  return `${value > 0 ? "+" : ""}${value.toLocaleString("fa-IR")}٪`;
}

function CheckpointCell({ cp }: { cp: PickCheckpoint | null }) {
  if (!cp) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cp.netReturnPercent >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"} dir="ltr">
      {formatSignedPercent(cp.netReturnPercent)}
    </span>
  );
}

const basePickColumns: DataTableColumn[] = [
  { id: "symbol", label: "نماد" },
  { id: "stance", label: "جهت" },
  { id: "basePrice", label: "قیمت مبنا", align: "end", cellClassName: "tabular-nums" },
  { id: "horizon5d", label: "۵ روزه", align: "end", cellClassName: "tabular-nums" },
  { id: "horizon20d", label: "۲۰ روزه", align: "end", cellClassName: "tabular-nums" },
  { id: "horizon60d", label: "۶۰ روزه", align: "end", cellClassName: "tabular-nums" },
  { id: "netReturnPercent", label: "بازده معیار", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "alphaPercent", label: "آلفا (TEDPIX)", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "verdict", label: "وضعیت" },
];

const editablePickColumns: DataTableColumn[] = [
  ...basePickColumns,
  { id: "actions", label: "اقدام", sortable: false, hideable: false, align: "end" },
];

export async function ChannelPostSection({ id }: { id: string }) {
  const { ctx, workspace } = await workspaceCtx({ portfolio: ["read"] });
  const editable = roleCan(workspace.role, { portfolio: ["write"] });
  if (!z.uuid().safeParse(id).success) notFound();

  const detail = await getChannelPostDetail(ctx, liveSources, id);
  if (!detail) notFound();

  const { item, source, picks, basket, branches } = detail;
  const original = item.postUrl ?? (source && telegramPostLink(item.dedupeKey, source));
  const prices = [
    ["ورود", item.entryPriceRial],
    ["هدف", item.targetPriceRial],
    ["حد ضرر", item.stopLossRial],
  ] as const;

  const existingPickSymbols = new Set(picks.map((p) => p.symbol));
  const suggestedSymbols = item.symbols.filter((s) => !existingPickSymbols.has(s));

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>
              {source?.name ?? "پست کانال"} · {ITEM_KIND_LABELS[item.kind]}
            </span>
            {basket && <Badge variant={verdictVariant(basket.verdict)}>{PICK_VERDICT_LABELS[basket.verdict]}</Badge>}
          </CardTitle>
          <CardDescription>
            دریافت در {item.createdAt.toLocaleString("fa-IR", { timeZone: "Asia/Tehran" })}
            {item.symbols.length > 0 ? ` · ${item.symbols.join("، ")}` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5 leading-8 wrap-anywhere">
          <div className="flex flex-wrap gap-4 text-sm text-primary underline underline-offset-4">
            {original && (
              <a href={original} target="_blank" rel="noreferrer">
                پست اصلی ↗
              </a>
            )}
            {item.inboxUrl && (
              <a href={item.inboxUrl} target="_blank" rel="noreferrer">
                پیام ورودی در بله ↗
              </a>
            )}
            {item.mediaFileKey && (
              <a href={`/api/files/${item.mediaFileKey.split("/").map(encodeURIComponent).join("/")}?download=1`}>دریافت پیوست</a>
            )}
          </div>
          {item.mediaType && !item.mediaFileKey && <p className="text-sm text-muted-foreground">مهلت نگهداری پیوست تمام شده است.</p>}
          <section>
            <h2 className="font-semibold">خلاصهٔ استخراج‌شده</h2>
            <p>{item.summary || "خلاصه منقضی شده است."}</p>
          </section>
          <div className="flex flex-wrap gap-4">
            {prices.map(([label, price]) => price !== null && <span key={label}>{label} {formatRial(price)}</span>)}
          </div>
          {item.rawText && (
            <section>
              <h2 className="font-semibold">متن اصلی پست</h2>
              <p dir="auto" className="whitespace-pre-wrap text-sm">
                {item.rawText}
              </p>
            </section>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>پیگیری و امتیازدهی نمادهای معرفی‌شده (واچ‌لیست / سبد هم‌وزن)</CardTitle>
          <CardDescription>
            عملکرد هر نماد با کسر کارمزد واقعی بورس ایران (۱٫۲۵٪ برای خرید) در افق‌های ۵، ۲۰ و ۶۰ روز معاملاتی و آلفا نسبت به شاخص کل (TEDPIX) سنجیده می‌شود.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {basket && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">بازده خالص سبد هم‌وزن</div>
                <div className="mt-1 text-lg font-bold tabular-nums" dir="ltr">
                  {formatSignedPercent(basket.netReturnPercent)}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {formatNumberFa(basket.evaluatedPicks)} از {formatNumberFa(basket.totalPicks)} نماد ارزیابی‌شده
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">آلفا نسبت به شاخص کل (TEDPIX)</div>
                <div className="mt-1 text-lg font-bold tabular-nums" dir="ltr">
                  {formatSignedPercent(basket.alphaPercent)}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  بازده شاخص: <span dir="ltr">{formatSignedPercent(basket.indexReturnPercent)}</span>
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">نرخ موفقیت نمادهای سبد</div>
                <div className="mt-1 text-lg font-bold tabular-nums">
                  {formatNumberFa(basket.winningPicks)} مثبت · {formatNumberFa(basket.alphaBeatPicks)} برتر از شاخص
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {formatNumberFa(basket.strongWinPicks)} موفقیت کامل
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">ایستگاه‌های قفل‌شدهٔ سبد</div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
                  <span>
                    ۵ روز: <strong dir="ltr">{formatSignedPercent(basket.horizon5dReturnPercent)}</strong>
                  </span>
                  <span>
                    ۲۰ روز: <strong dir="ltr">{formatSignedPercent(basket.horizon20dReturnPercent)}</strong>
                  </span>
                  <span>
                    ۶۰ روز: <strong dir="ltr">{formatSignedPercent(basket.horizon60dReturnPercent)}</strong>
                  </span>
                </div>
              </div>
            </div>
          )}

          {picks.length > 0 ? (
            <DataTable
              storageKey="channel-post-picks"
              caption="نمادهای معرفی‌شده در پست"
              columns={editable ? editablePickColumns : basePickColumns}
              rows={picks.map((pick) => {
                const ev = pick.evaluation;
                const basePrice = ev.baselinePriceRial ?? pick.baselinePriceRial;
                return {
                  id: pick.id,
                  className: !pick.active ? "opacity-55" : undefined,
                  cells: {
                    symbol: (
                      <>
                        <div className="font-medium">{pick.symbol}</div>
                        {pick.note && <div className="text-[11px] text-muted-foreground">{pick.note}</div>}
                        {!pick.active && <div className="text-[11px] text-muted-foreground">خارج از امتیازدهی</div>}
                      </>
                    ),
                    stance: (
                      <Badge variant={pick.stance === "bullish" ? "secondary" : "destructive"}>
                        {PICK_STANCE_LABELS[pick.stance]}
                      </Badge>
                    ),
                    basePrice: basePrice ? formatRial(basePrice) : "—",
                    horizon5d: <CheckpointCell cp={ev.horizon5d} />,
                    horizon20d: <CheckpointCell cp={ev.horizon20d} />,
                    horizon60d: <CheckpointCell cp={ev.horizon60d} />,
                    netReturnPercent: formatSignedPercent(ev.netReturnPercent),
                    alphaPercent:
                      ev.alphaPercent === null ? (
                        "—"
                      ) : (
                        <Badge variant={ev.alphaPercent > 0 ? "secondary" : "outline"}>
                          {formatSignedPercent(ev.alphaPercent)}
                        </Badge>
                      ),
                    verdict: <Badge variant={verdictVariant(ev.verdict)}>{PICK_VERDICT_LABELS[ev.verdict]}</Badge>,
                    actions: editable ? (
                      <PickRowControls
                        pickId={pick.id}
                        itemId={item.id}
                        symbol={pick.symbol}
                        stance={pick.stance}
                        active={pick.active}
                        baselinePriceRial={basePrice ? basePrice.toString() : null}
                        branches={branches}
                      />
                    ) : null,
                  },
                  sortValues: {
                    symbol: pick.symbol,
                    stance: PICK_STANCE_LABELS[pick.stance],
                    basePrice: bigintSortValue(basePrice),
                    horizon5d: ev.horizon5d?.netReturnPercent ?? null,
                    horizon20d: ev.horizon20d?.netReturnPercent ?? null,
                    horizon60d: ev.horizon60d?.netReturnPercent ?? null,
                    netReturnPercent: ev.netReturnPercent,
                    alphaPercent: ev.alphaPercent,
                    verdict: PICK_VERDICT_LABELS[ev.verdict],
                  },
                };
              })}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              هنوز نماد قابل پیگیری روی این پست ثبت نشده است. از بخش زیر می‌توانید نمادهای ذکرشده را به واچ‌لیست تبدیل کنید.
            </p>
          )}

          {editable && <PostPicksPromoteForm itemId={item.id} suggestedSymbols={suggestedSymbols} />}
        </CardContent>
      </Card>
    </>
  );
}

export function ChannelPostSkeleton() {
  return (
    <div className="grid gap-5" aria-hidden="true">
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-4 w-44" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-24 w-full rounded-md" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-4 w-80" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
        </CardContent>
      </Card>
    </div>
  );
}
