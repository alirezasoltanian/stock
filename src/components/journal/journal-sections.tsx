import { cache } from "react";
import { AlertTriangleIcon, ShieldCheckIcon } from "lucide-react";

import { NewDecisionDialog, ReviewDecisionDialog } from "@/components/journal/journal-dialogs";
import { RulesPanel } from "@/components/journal/rules-panel";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { isoToJalali, tehranDate } from "@/lib/dates";
import { formatJalali, formatNumberFa, formatRial } from "@/lib/format";
import {
  ACTION_LABELS,
  BIAS_LABELS,
  EMOTION_LABELS,
  HORIZON_LABELS,
  QUADRANT_LABELS,
  plannedRiskReward,
  processOutcomeQuadrant,
  realizedRMultiple,
} from "@/lib/journal/metrics";
import type { RuleEvaluation } from "@/lib/journal/rules-engine";
import { journalDashboard, listPersonalRules } from "@/lib/journal/service";

const getJournalAccess = cache(async () => {
  const { ctx, workspace } = await workspaceCtx({ portfolio: ["read"] });
  const editable = roleCan(workspace.role, { portfolio: ["write"] });
  const todayIso = tehranDate();
  const todayJalali = isoToJalali(todayIso);
  return { ctx, editable, todayIso, todayJalali };
});

const getJournalDashboard = cache(async () => {
  const { ctx, todayIso } = await getJournalAccess();
  return journalDashboard(ctx, todayIso);
});

export async function JournalNewDecisionAction() {
  const { editable, todayJalali } = await getJournalAccess();
  if (!editable) return null;
  return <NewDecisionDialog today={todayJalali} />;
}

export async function JournalSummarySection() {
  const { summary } = await getJournalDashboard();

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Card>
        <CardHeader>
          <CardDescription>نرخ پایبندی به قواعد</CardDescription>
          <CardTitle className="tabular-nums">
            {summary.adherenceRate === null ? "—" : `${Math.round(summary.adherenceRate * 100).toLocaleString("fa-IR")}٪`}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          از {formatNumberFa(summary.reviewed)} تصمیم بازبینی‌شده
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardDescription>میانگین ضریب ریسک (R)</CardDescription>
          <CardTitle className="tabular-nums" dir="ltr">
            {summary.averageR === null ? "—" : `${summary.averageR > 0 ? "+" : ""}${summary.averageR.toLocaleString("fa-IR")}R`}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">بر اساس حد ضرر و قیمت خروج ثبت‌شده</CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardDescription>بردهای خطرناک (فرآیند غلط)</CardDescription>
          <CardTitle className="tabular-nums">{formatNumberFa(summary.quadrants.dangerousWin)}</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          برد شایسته: {formatNumberFa(summary.quadrants.deservedWin)} · خطای انضباطی: {formatNumberFa(summary.quadrants.disciplineError)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardDescription>در انتظار بازبینی امروز</CardDescription>
          <CardTitle className="tabular-nums">{formatNumberFa(summary.dueForReview)}</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">کل تصمیم‌ها: {formatNumberFa(summary.total)}</CardContent>
      </Card>
    </div>
  );
}

export async function JournalRulesSection() {
  const { ctx, editable } = await getJournalAccess();
  const rules = await listPersonalRules(ctx);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheckIcon className="size-4" /> قواعد شخصی ({formatNumberFa(rules.filter((r) => r.active).length)} فعال)
        </CardTitle>
        <CardDescription>
          این قواعد قبل از تأیید پیشنهادهای معامله و در گفتگوی دستیار روی وزن سهم، تمرکز صنعت TSETMC، نقدینگی و نسبت R/R شما چک می‌شوند.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <RulesPanel rules={rules} editable={editable} />
      </CardContent>
    </Card>
  );
}

export async function JournalEntriesBody() {
  const [{ entries }, { editable, todayIso }] = await Promise.all([getJournalDashboard(), getJournalAccess()]);

  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        هنوز تصمیمی در ژورنال ثبت نشده است. با دکمهٔ «تصمیم جدید» یا از طریق چت با دستیار اولین تصمیم خود را ثبت کنید.
      </p>
    );
  }

  return (
    <>
      {entries.map((entry) => {
        const plannedRR =
          entry.action === "buy" || entry.action === "sell"
            ? plannedRiskReward({
                side: entry.action,
                entryPriceRial: entry.entryPriceRial,
                stopLossRial: entry.stopLossRial,
                targetPriceRial: entry.targetPriceRial,
              })
            : null;
        const realizedR =
          entry.reviewedAt && (entry.action === "buy" || entry.action === "sell")
            ? realizedRMultiple({
                side: entry.action,
                entryPriceRial: entry.entryPriceRial,
                stopLossRial: entry.stopLossRial,
                exitPriceRial: entry.exitPriceRial,
              })
            : null;
        const quadrant =
          entry.processQuality && entry.outcomeQuality ? processOutcomeQuadrant(entry.processQuality, entry.outcomeQuality) : null;
        const snapshot = Array.isArray(entry.ruleChecksSnapshot) ? (entry.ruleChecksSnapshot as RuleEvaluation[]) : [];
        const failedRules = snapshot.filter((item) => item.status === "fail");
        const due = !entry.reviewedAt && Boolean(entry.reviewOn && entry.reviewOn <= todayIso);

        return (
          <div key={entry.id} className="grid gap-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">{entry.symbol}</span>
                <Badge variant={entry.action === "buy" ? "default" : "outline"}>{ACTION_LABELS[entry.action]}</Badge>
                <Badge variant="secondary">{HORIZON_LABELS[entry.horizon]}</Badge>
                <Badge variant="outline">{EMOTION_LABELS[entry.emotionalState]}</Badge>
                {due && <Badge variant="destructive">سررسید بازبینی</Badge>}
                {quadrant && (
                  <Badge variant={quadrant === "dangerous_win" || quadrant === "discipline_error" ? "destructive" : "secondary"}>
                    {QUADRANT_LABELS[quadrant].title}
                  </Badge>
                )}
                {realizedR !== null && (
                  <Badge variant="outline" dir="ltr" className="tabular-nums">
                    {realizedR > 0 ? "+" : ""}
                    {(Math.round(realizedR * 100) / 100).toLocaleString("fa-IR")}R
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                <span>{formatJalali(entry.decidedOn)}</span>
                {editable && !entry.reviewedAt && <ReviewDecisionDialog entryId={entry.id} symbol={entry.symbol} />}
              </div>
            </div>

            <div className="grid gap-1 text-sm">
              <p>
                <span className="font-medium">تز:</span> {entry.thesis}
              </p>
              {entry.invalidation && (
                <p className="text-muted-foreground">
                  <span className="font-medium text-foreground">شرط ابطال:</span> {entry.invalidation}
                </p>
              )}
              {entry.preMortem && (
                <p className="text-muted-foreground">
                  <span className="font-medium text-foreground">پیش‌مرگ:</span> {entry.preMortem}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
              {entry.entryPriceRial && <span>ورود: {formatRial(entry.entryPriceRial)}</span>}
              {entry.stopLossRial && <span>حد ضرر: {formatRial(entry.stopLossRial)}</span>}
              {entry.targetPriceRial && <span>هدف: {formatRial(entry.targetPriceRial)}</span>}
              {plannedRR !== null && <span>پاداش/ریسک: {(Math.round(plannedRR * 100) / 100).toLocaleString("fa-IR")}R</span>}
              <span>اطمینان: {entry.confidence.toLocaleString("fa-IR")}/۵</span>
              {entry.reviewOn && <span>بازبینی: {formatJalali(entry.reviewOn)}</span>}
            </div>

            {entry.biases.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {entry.biases.map((bias) => (
                  <Badge key={bias} variant="outline" className="text-xs">
                    {BIAS_LABELS[bias] ?? bias}
                  </Badge>
                ))}
              </div>
            )}

            {failedRules.length > 0 && (
              <div className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">
                <div className="mb-1 flex items-center gap-1 font-medium">
                  <AlertTriangleIcon className="size-3.5" /> نقض قواعد در لحظهٔ ثبت تصمیم:
                </div>
                <ul className="list-disc ps-4">
                  {failedRules.map((item) => (
                    <li key={item.ruleId}>
                      {item.title}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {entry.lesson && (
              <div className="rounded-lg bg-muted p-2.5 text-sm">
                <span className="font-medium">درس‌آموخته:</span> {entry.lesson}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function JournalNewDecisionActionSkeleton() {
  return <Skeleton className="h-8 w-28 rounded-lg" aria-hidden="true" />;
}

export function JournalSummarySkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 4 }).map((_, index) => (
        <Card key={index}>
          <CardHeader>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-7 w-20" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-3.5 w-36" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function JournalRulesSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheckIcon className="size-4" /> قواعد شخصی
        </CardTitle>
        <CardDescription>
          این قواعد قبل از تأیید پیشنهادهای معامله و در گفتگوی دستیار روی وزن سهم، تمرکز صنعت TSETMC، نقدینگی و نسبت R/R شما چک می‌شوند.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-10 w-full rounded-md" />
        <Skeleton className="h-10 w-full rounded-md" />
      </CardContent>
    </Card>
  );
}

export function JournalEntriesBodySkeleton() {
  return (
    <div className="grid gap-4" aria-hidden="true">
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
    </div>
  );
}
