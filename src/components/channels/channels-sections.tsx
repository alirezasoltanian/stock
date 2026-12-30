import Link from "next/link";
import { AlertTriangleIcon, AwardIcon, GitBranchIcon, ListChecksIcon, RadioIcon } from "lucide-react";

import { QuickPromoteWatchlistButton } from "@/components/channels/channel-picks-controls";
import {
  ContextCursorBar,
  DeleteBranchButton,
  ForkBranchDialog,
  InboxBindBar,
  PasteSignalDialog,
  SignalActionControls,
} from "@/components/channels/channels-controls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { bigintSortValue } from "@/components/ui/data-table-utils";
import { Skeleton } from "@/components/ui/skeleton";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { ALLOCATION_MODE_LABELS, ITEM_KIND_LABELS } from "@/lib/channels/engine";
import { PICK_VERDICT_LABELS, type PickVerdict } from "@/lib/channels/picks-engine";
import { channelsDashboard } from "@/lib/channels/service";
import { tehranDate } from "@/lib/dates";
import { formatJalali, formatNumberFa, formatRial, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { listAccounts } from "@/lib/portfolio/service";

const branchesColumns: DataTableColumn[] = [
  { id: "name", label: "شاخه" },
  { id: "allocationMode", label: "روش تخصیص", cellClassName: "text-xs text-muted-foreground" },
  { id: "netWorth", label: "ارزش فعلی", align: "end", cellClassName: "tabular-nums" },
  { id: "returnPercent", label: "بازده شاخه", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "alpha", label: "نسبت به دست‌نخورده (Alpha)", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "actionsCount", label: "معاملات", align: "end", cellClassName: "tabular-nums" },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

const signalScorecardsColumns: DataTableColumn[] = [
  { id: "sourceName", label: "کانال / تحلیلگر", cellClassName: "font-medium" },
  { id: "totalSignals", label: "کل سیگنال‌ها", align: "end", cellClassName: "tabular-nums" },
  { id: "hitRate", label: "نرخ موفقیت", align: "end", cellClassName: "tabular-nums" },
  { id: "avgReturnPercent", label: "میانگین بازده خالص", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "profitFactor", label: "Profit Factor", align: "end", cellClassName: "tabular-nums" },
  { id: "targetsStops", label: "تارگت / استاپ", align: "end", cellClassName: "tabular-nums" },
  { id: "flipFlopCount", label: "تغییر موضع", align: "end", cellClassName: "tabular-nums" },
];

const watchlistScorecardsColumns: DataTableColumn[] = [
  { id: "sourceName", label: "کانال / تحلیلگر", cellClassName: "font-medium" },
  { id: "totalBaskets", label: "سبد / نماد", align: "end", cellClassName: "tabular-nums" },
  { id: "hitRate", label: "نرخ برد مطلق", align: "end", cellClassName: "tabular-nums" },
  { id: "alphaHitRate", label: "غلبه بر شاخص", align: "end", cellClassName: "tabular-nums" },
  { id: "avgReturnPercent", label: "میانگین بازده خالص", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "avgAlphaPercent", label: "میانگین آلفا (TEDPIX)", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
  { id: "confidenceScore", label: "امتیاز تعدیل‌شده", align: "end", cellClassName: "tabular-nums", cellDir: "ltr" },
];

function verdictBadgeVariant(verdict: PickVerdict): "default" | "secondary" | "destructive" | "outline" {
  if (verdict === "strong_win") return "default";
  if (verdict === "market_ride" || verdict === "defensive") return "secondary";
  if (verdict === "loss") return "destructive";
  return "outline";
}

function formatSignedPercent(value: number | null): string {
  if (value === null) return "—";
  return `${value > 0 ? "+" : ""}${value.toLocaleString("fa-IR")}٪`;
}

export async function ChannelsHeaderActions() {
  const { workspace } = await workspaceCtx({ portfolio: ["read"] });
  const editable = roleCan(workspace.role, { portfolio: ["write"] });
  if (!editable) return null;

  return (
    <div className="flex flex-wrap gap-2">
      <PasteSignalDialog />
      <ForkBranchDialog />
    </div>
  );
}

export async function ChannelsDashboardSection() {
  const { ctx, workspace } = await workspaceCtx({ portfolio: ["read"] });
  const editable = roleCan(workspace.role, { portfolio: ["write"] });

  const [dash, accounts] = await Promise.all([channelsDashboard(ctx, liveSources), listAccounts(ctx)]);
  const accountOptions = accounts.map((a) => ({ id: a.id, label: `${a.holderName} · ${a.brokerName}` }));
  const branchOptions = dash.branches.map((b) => ({ id: b.id, name: b.name }));

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <RadioIcon className="size-4" /> اینباکس تلگرام / بله و کنترل کانتکست
          </CardTitle>
          <CardDescription>
            پیام‌های فورواردشده از تلگرام یا بله (متن، عکس، ویس و فایل) با تشخیص منبع واحد ذخیره می‌شوند و فقط پیام‌های بازهٔ فعال وارد کانتکست دستیار می‌شوند.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <InboxBindBar
            editable={editable}
            channels={dash.inboxChannels.map((c) => ({
              id: c.id,
              title: c.title,
              baleChatId: c.baleChatId,
              platform: c.platform,
            }))}
          />
          <ContextCursorBar mode={dash.cursor.mode} windowDays={dash.cursor.windowDays} focusFilter={dash.cursor.focusFilter} />
        </CardContent>
      </Card>

      {dash.radar.length > 0 && (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>رادار اجماع و تضاد تحلیلگران (۷ روز اخیر)</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 ps-4">
              {dash.radar.map((item) => (
                <li key={item.symbol}>
                  <span className="font-semibold">{item.symbol}:</span>{" "}
                  {item.kind === "conflict"
                    ? `تضاد نظر — خرید: ${item.buySources.join("، ")} | فروش: ${item.sellSources.join("، ")}`
                    : item.kind === "consensus_buy"
                      ? `اجماع خرید (${item.buySources.join("، ")})`
                      : `اجماع فروش (${item.sellSources.join("، ")})`}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <GitBranchIcon className="size-4" /> درخت شاخه‌های آزمایشی (What-If Branches)
          </CardTitle>
          <CardDescription>
            مقایسهٔ هر شاخهٔ آزمایشی با سبد واقعی `main` ({formatToman(dash.mainNetWorthRial)}) و مرجع «اگر دست نمی‌زدم» (`do-nothing`).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {dash.branches.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              هنوز شاخه‌ای از `main` منشعب نشده است. با دکمهٔ «ساخت شاخهٔ جدید» می‌توانید شاخه‌ای برای یک کانال یا سناریو بسازید.
            </p>
          ) : (
            <DataTable
              storageKey="channels-branches"
              caption="درخت شاخه‌های آزمایشی"
              columns={branchesColumns}
              rows={dash.branches.map((branch) => {
                const alpha = branch.evaluation.alphaVsDoNothingPercent;
                return {
                  id: branch.id,
                  cells: {
                    name: (
                      <>
                        <div className="font-medium">{branch.name}</div>
                        <div className="text-xs text-muted-foreground">
                          انشعاب از {formatJalali(branch.forkedOn)}
                          {branch.description ? ` · ${branch.description}` : ""}
                        </div>
                      </>
                    ),
                    allocationMode: ALLOCATION_MODE_LABELS[branch.allocationMode],
                    netWorth: formatToman(branch.evaluation.netWorthRial),
                    returnPercent: (
                      <>
                        {branch.evaluation.returnPercent > 0 ? "+" : ""}
                        {branch.evaluation.returnPercent.toLocaleString("fa-IR")}٪
                      </>
                    ),
                    alpha: (
                      <Badge variant={alpha >= 0 ? "secondary" : "destructive"}>
                        {alpha > 0 ? "+" : ""}
                        {alpha.toLocaleString("fa-IR")}٪
                      </Badge>
                    ),
                    actionsCount: formatNumberFa(branch.actions.length),
                    actions: editable ? <DeleteBranchButton branchId={branch.id} name={branch.name} /> : null,
                  },
                  sortValues: {
                    name: branch.name,
                    allocationMode: ALLOCATION_MODE_LABELS[branch.allocationMode],
                    netWorth: bigintSortValue(branch.evaluation.netWorthRial),
                    returnPercent: branch.evaluation.returnPercent,
                    alpha,
                    actionsCount: branch.actions.length,
                  },
                };
              })}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AwardIcon className="size-4" /> کارنامهٔ سیگنال‌های صریح کانال‌ها
          </CardTitle>
          <CardDescription>
            ارزیابی خالص سیگنال‌های صریح خرید و فروش پس از بسته شدن بازار (با کسر کارمزد واقعی بورس ایران)؛ سیگنال‌های تازه یا در انتظار رسیدن به قیمت ورود تا فعال شدن در امتیاز لحاظ نمی‌شوند.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {dash.scorecards.length === 0 ? (
            <p className="text-sm text-muted-foreground">با ثبت اولین سیگنال‌های خرید و فروش، کارنامهٔ هر کانال اینجا محاسبه می‌شود.</p>
          ) : (
            <DataTable
              storageKey="channels-signal-scorecards"
              caption="کارنامهٔ سیگنال‌های صریح کانال‌ها"
              columns={signalScorecardsColumns}
              rows={dash.scorecards.map((card) => ({
                id: card.sourceId,
                cells: {
                  sourceName: card.sourceName,
                  totalSignals: (
                    <>
                      <div>{formatNumberFa(card.totalSignals)}</div>
                      {card.pendingSignals > 0 && (
                        <div className="text-[11px] text-muted-foreground">
                          {formatNumberFa(card.evaluatedSignals)} ارزیابی‌شده ·{" "}
                          {card.waitingEntrySignals === card.pendingSignals
                            ? `${formatNumberFa(card.waitingEntrySignals)} در انتظار ورود`
                            : `${formatNumberFa(card.pendingSignals)} در انتظار`}
                        </div>
                      )}
                    </>
                  ),
                  hitRate: card.hitRate === null ? "—" : `${Math.round(card.hitRate * 100).toLocaleString("fa-IR")}٪`,
                  avgReturnPercent: formatSignedPercent(card.avgReturnPercent),
                  profitFactor: card.profitFactor === null ? "—" : card.profitFactor.toLocaleString("fa-IR"),
                  targetsStops: `${formatNumberFa(card.targetsHit)} / ${formatNumberFa(card.stopsHit)}`,
                  flipFlopCount: card.flipFlopCount > 0 ? <Badge variant="destructive">{formatNumberFa(card.flipFlopCount)}</Badge> : "۰",
                },
                sortValues: {
                  sourceName: card.sourceName,
                  totalSignals: card.totalSignals,
                  hitRate: card.hitRate,
                  avgReturnPercent: card.avgReturnPercent,
                  profitFactor: card.profitFactor,
                  targetsStops: card.targetsHit - card.stopsHit,
                  flipFlopCount: card.flipFlopCount,
                },
              }))}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ListChecksIcon className="size-4" /> کارنامهٔ واچ‌لیست‌ها و معرفی‌های کانال (سبد هم‌وزن)
          </CardTitle>
          <CardDescription>
            هر پست معرفی یا واچ‌لیست چندسهمی به‌عنوان یک سبد هم‌وزن در افق ۲۰ روز معاملاتی (یا جاری) با کسر کارمزد و مقایسهٔ آلفا نسبت به شاخص کل (TEDPIX) امتیازدهی می‌شود.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {dash.watchlistScorecards.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              هنوز واچ‌لیست یا معرفی قابل پیگیری ثبت نشده است؛ پیام‌های واچ‌لیست خودکار استخراج می‌شوند یا می‌توانید هر پست تحلیلی را از فید زیر به واچ‌لیست تبدیل کنید.
            </p>
          ) : (
            <DataTable
              storageKey="channels-watchlist-scorecards"
              caption="کارنامهٔ واچ‌لیست‌ها و معرفی‌های کانال"
              columns={watchlistScorecardsColumns}
              rows={dash.watchlistScorecards.map((card) => ({
                id: card.sourceId,
                cells: {
                  sourceName: card.sourceName,
                  totalBaskets: (
                    <>
                      <div>
                        {formatNumberFa(card.totalBaskets)} سبد · {formatNumberFa(card.totalPicks)} نماد
                      </div>
                      {card.pendingBaskets > 0 && (
                        <div className="text-[11px] text-muted-foreground">
                          {formatNumberFa(card.evaluatedBaskets)} ارزیابی‌شده · {formatNumberFa(card.pendingBaskets)} در انتظار بازار
                        </div>
                      )}
                    </>
                  ),
                  hitRate: card.hitRate === null ? "—" : `${Math.round(card.hitRate * 100).toLocaleString("fa-IR")}٪`,
                  alphaHitRate: card.alphaHitRate === null ? "—" : `${Math.round(card.alphaHitRate * 100).toLocaleString("fa-IR")}٪`,
                  avgReturnPercent: formatSignedPercent(card.avgReturnPercent),
                  avgAlphaPercent:
                    card.avgAlphaPercent === null ? (
                      "—"
                    ) : (
                      <Badge variant={card.avgAlphaPercent > 0 ? "secondary" : "destructive"}>
                        {formatSignedPercent(card.avgAlphaPercent)}
                      </Badge>
                    ),
                  confidenceScore: formatSignedPercent(card.confidenceScore),
                },
                sortValues: {
                  sourceName: card.sourceName,
                  totalBaskets: card.totalPicks,
                  hitRate: card.hitRate,
                  alphaHitRate: card.alphaHitRate,
                  avgReturnPercent: card.avgReturnPercent,
                  avgAlphaPercent: card.avgAlphaPercent,
                  confidenceScore: card.confidenceScore,
                },
              }))}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>فید بازهٔ فعال ({formatNumberFa(dash.activeItems.length)} مورد)</CardTitle>
          <CardDescription>فقط پیام‌های داخل فیلتر فعال بالا نمایش داده می‌شوند و وارد کانتکست دستیار می‌شوند.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {dash.activeItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">در بازهٔ انتخاب‌شده پیامی نیست؛ پیام فوروارد کنید یا بازه را عوض کنید.</p>
          ) : (
            dash.activeItems.map((item) => (
              <div key={item.id} className="grid gap-2 rounded-xl border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={item.kind === "signal_buy" ? "default" : item.kind === "signal_sell" ? "destructive" : "secondary"}>
                      {ITEM_KIND_LABELS[item.kind]}
                    </Badge>
                    {item.primarySymbol && <span className="font-semibold">{item.primarySymbol}</span>}
                    <Badge variant="outline">{item.sourceName}</Badge>
                    {item.evaluation?.status === "hit_target" && <Badge variant="secondary">به تارگت رسید</Badge>}
                    {item.evaluation?.status === "hit_stop" && <Badge variant="destructive">حد ضرر خورد</Badge>}
                    {item.evaluation?.status === "closed" && <Badge variant="outline">بسته‌شده</Badge>}
                    {item.evaluation?.status === "waiting_entry" && <Badge variant="outline">در انتظار ورود</Badge>}
                    {item.evaluation?.status === "awaiting_market" && <Badge variant="outline">در انتظار بازار</Badge>}
                    {item.evaluation?.status === "open" && item.evaluation.netReturnPercent !== null && (
                      <Badge variant={item.evaluation.netReturnPercent >= 0 ? "secondary" : "destructive"} dir="ltr" className="tabular-nums">
                        {formatSignedPercent(item.evaluation.netReturnPercent)}
                      </Badge>
                    )}
                    {item.pickBasket && (
                      <>
                        <Badge variant="outline">
                          واچ‌لیست · {formatNumberFa(item.pickBasket.totalPicks)} نماد
                        </Badge>
                        <Badge variant={verdictBadgeVariant(item.pickBasket.verdict)}>
                          {PICK_VERDICT_LABELS[item.pickBasket.verdict]}
                        </Badge>
                        {item.pickBasket.netReturnPercent !== null && (
                          <Badge
                            variant={item.pickBasket.netReturnPercent >= 0 ? "secondary" : "destructive"}
                            dir="ltr"
                            className="tabular-nums"
                          >
                            سبد {formatSignedPercent(item.pickBasket.netReturnPercent)}
                          </Badge>
                        )}
                        {item.pickBasket.alphaPercent !== null && (
                          <Badge
                            variant={item.pickBasket.alphaPercent > 0 ? "secondary" : "outline"}
                            dir="ltr"
                            className="tabular-nums"
                          >
                            آلفا {formatSignedPercent(item.pickBasket.alphaPercent)}
                          </Badge>
                        )}
                      </>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground tabular-nums">{formatJalali(tehranDate(item.publishedAt))}</span>
                </div>
                <p className="text-sm">{item.summary || "خلاصه منقضی شده است."}</p>
                {item.pickBasket && (
                  <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                    {item.pickBasket.picks.map((pick) => (
                      <Badge key={pick.id} variant="outline" className="font-normal">
                        {pick.symbol}
                        {pick.evaluation.netReturnPercent !== null && (
                          <span className="ms-1 tabular-nums" dir="ltr">
                            {formatSignedPercent(pick.evaluation.netReturnPercent)}
                          </span>
                        )}
                      </Badge>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Link className="w-fit text-xs underline underline-offset-4" href={`/channels/posts/${item.id}`}>
                    مشاهدهٔ نسخه داخلی پست{item.pickBasket ? " و جدول عملکرد نمادها" : ""}
                  </Link>
                  {editable && !item.pickBasket && (item.kind === "analysis" || item.kind === "news") && item.symbols.length > 0 && (
                    <QuickPromoteWatchlistButton itemId={item.id} symbols={item.symbols} />
                  )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                  {item.entryPriceRial && <span>ورود: {formatRial(item.entryPriceRial)}</span>}
                  {item.targetPriceRial && <span>تارگت: {formatRial(item.targetPriceRial)}</span>}
                  {item.stopLossRial && <span>حد ضرر: {formatRial(item.stopLossRial)}</span>}
                </div>
                {editable && item.primarySymbol && (item.kind === "signal_buy" || item.kind === "signal_sell") && (
                  <SignalActionControls
                    itemId={item.id}
                    symbol={item.primarySymbol}
                    side={item.kind === "signal_buy" ? "buy" : "sell"}
                    entryPriceRial={item.entryPriceRial ? item.entryPriceRial.toString() : null}
                    branches={branchOptions}
                    accounts={accountOptions}
                  />
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function ChannelsHeaderActionsSkeleton() {
  return (
    <div className="flex flex-wrap gap-2" aria-hidden="true">
      <Skeleton className="h-8 w-28 rounded-lg" />
      <Skeleton className="h-8 w-32 rounded-lg" />
    </div>
  );
}

export function ChannelsDashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <RadioIcon className="size-4" /> اینباکس تلگرام / بله و کنترل کانتکست
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-9 w-72 rounded-md" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <GitBranchIcon className="size-4" /> درخت شاخه‌های آزمایشی (What-If Branches)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AwardIcon className="size-4" /> کارنامهٔ سیگنال‌های صریح کانال‌ها
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md" />
        </CardContent>
      </Card>
    </div>
  );
}
