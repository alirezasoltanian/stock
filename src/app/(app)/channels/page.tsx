import Link from "next/link";
import type { Metadata } from "next";
import { AlertTriangleIcon, AwardIcon, GitBranchIcon, RadioIcon } from "lucide-react";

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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { ALLOCATION_MODE_LABELS, ITEM_KIND_LABELS } from "@/lib/channels/engine";
import { channelsDashboard } from "@/lib/channels/service";
import { tehranDate } from "@/lib/dates";
import { formatJalali, formatNumberFa, formatRial, formatToman } from "@/lib/format";
import { liveSources } from "@/lib/market/sources";
import { listAccounts } from "@/lib/portfolio/service";

export const metadata: Metadata = { title: "کانال‌ها و شاخه‌های آزمایشی" };

export default async function ChannelsPage() {
  const { ctx, workspace } = await workspaceCtx({ portfolio: ["read"] });
  const editable = roleCan(workspace.role, { portfolio: ["write"] });

  const [dash, accounts] = await Promise.all([channelsDashboard(ctx, liveSources), listAccounts(ctx)]);
  const accountOptions = accounts.map((a) => ({ id: a.id, label: `${a.holderName} · ${a.brokerName}` }));
  const branchOptions = dash.branches.map((b) => ({ id: b.id, name: b.name }));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">کانال‌ها و شاخه‌های آزمایشی</h1>
          <p className="text-sm text-muted-foreground">
            اینباکس تلگرام و بله (پشتیبان)، کارنامهٔ بی‌طرفانهٔ تحلیلگران و درخت گیتی شاخه‌های What-If برای سنجش سیگنال‌ها پیش از ادغام در `main`.
          </p>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <PasteSignalDialog />
            <ForkBranchDialog />
          </div>
        )}
      </div>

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
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>شاخه</TableHead>
                  <TableHead>روش تخصیص</TableHead>
                  <TableHead className="text-end">ارزش فعلی</TableHead>
                  <TableHead className="text-end">بازده شاخه</TableHead>
                  <TableHead className="text-end">نسبت به دست‌نخورده (Alpha)</TableHead>
                  <TableHead className="text-end">معاملات</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {dash.branches.map((branch) => {
                  const alpha = branch.evaluation.alphaVsDoNothingPercent;
                  return (
                    <TableRow key={branch.id}>
                      <TableCell>
                        <div className="font-medium">{branch.name}</div>
                        <div className="text-xs text-muted-foreground">
                          انشعاب از {formatJalali(branch.forkedOn)}
                          {branch.description ? ` · ${branch.description}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{ALLOCATION_MODE_LABELS[branch.allocationMode]}</TableCell>
                      <TableCell className="text-end tabular-nums">{formatToman(branch.evaluation.netWorthRial)}</TableCell>
                      <TableCell className="text-end tabular-nums" dir="ltr">
                        {branch.evaluation.returnPercent > 0 ? "+" : ""}
                        {branch.evaluation.returnPercent.toLocaleString("fa-IR")}٪
                      </TableCell>
                      <TableCell className="text-end tabular-nums" dir="ltr">
                        <Badge variant={alpha >= 0 ? "secondary" : "destructive"}>
                          {alpha > 0 ? "+" : ""}
                          {alpha.toLocaleString("fa-IR")}٪
                        </Badge>
                      </TableCell>
                      <TableCell className="text-end tabular-nums">{formatNumberFa(branch.actions.length)}</TableCell>
                      <TableCell className="text-end">
                        {editable && <DeleteBranchButton branchId={branch.id} name={branch.name} />}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AwardIcon className="size-4" /> کارنامهٔ کانال‌ها و تحلیلگران
          </CardTitle>
          <CardDescription>
            ارزیابی خالص سیگنال‌های فعال پس از بسته شدن بازار (با کسر کارمزد واقعی بورس ایران)؛ سیگنال‌های تازه یا در انتظار رسیدن به قیمت ورود تا فعال شدن در امتیاز لحاظ نمی‌شوند.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {dash.scorecards.length === 0 ? (
            <p className="text-sm text-muted-foreground">با ثبت اولین سیگنال‌های خرید و فروش، کارنامهٔ هر کانال اینجا محاسبه می‌شود.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>کانال / تحلیلگر</TableHead>
                  <TableHead className="text-end">کل سیگنال‌ها</TableHead>
                  <TableHead className="text-end">نرخ موفقیت</TableHead>
                  <TableHead className="text-end">میانگین بازده خالص</TableHead>
                  <TableHead className="text-end">Profit Factor</TableHead>
                  <TableHead className="text-end">تارگت / استاپ</TableHead>
                  <TableHead className="text-end">تغییر موضع</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dash.scorecards.map((card) => (
                  <TableRow key={card.sourceId}>
                    <TableCell className="font-medium">{card.sourceName}</TableCell>
                    <TableCell className="text-end tabular-nums">
                      <div>{formatNumberFa(card.totalSignals)}</div>
                      {card.pendingSignals > 0 && (
                        <div className="text-[11px] text-muted-foreground">
                          {formatNumberFa(card.evaluatedSignals)} ارزیابی‌شده ·{" "}
                          {card.waitingEntrySignals === card.pendingSignals
                            ? `${formatNumberFa(card.waitingEntrySignals)} در انتظار ورود`
                            : `${formatNumberFa(card.pendingSignals)} در انتظار`}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {card.hitRate === null ? "—" : `${Math.round(card.hitRate * 100).toLocaleString("fa-IR")}٪`}
                    </TableCell>
                    <TableCell className="text-end tabular-nums" dir="ltr">
                      {card.avgReturnPercent === null
                        ? "—"
                        : `${card.avgReturnPercent > 0 ? "+" : ""}${card.avgReturnPercent.toLocaleString("fa-IR")}٪`}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {card.profitFactor === null ? "—" : card.profitFactor.toLocaleString("fa-IR")}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {formatNumberFa(card.targetsHit)} / {formatNumberFa(card.stopsHit)}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {card.flipFlopCount > 0 ? <Badge variant="destructive">{formatNumberFa(card.flipFlopCount)}</Badge> : "۰"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
                        {item.evaluation.netReturnPercent > 0 ? "+" : ""}
                        {item.evaluation.netReturnPercent.toLocaleString("fa-IR")}٪
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground tabular-nums">{formatJalali(tehranDate(item.publishedAt))}</span>
                </div>
                <p className="text-sm">{item.summary || "خلاصه منقضی شده است."}</p>
                <Link className="w-fit text-xs underline underline-offset-4" href={`/channels/posts/${item.id}`}>مشاهدهٔ نسخه داخلی پست</Link>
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
    </>
  );
}
