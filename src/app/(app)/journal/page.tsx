import type { Metadata } from "next";
import { Suspense } from "react";

import {
  JournalEntriesBody,
  JournalEntriesBodySkeleton,
  JournalNewDecisionAction,
  JournalNewDecisionActionSkeleton,
  JournalRulesSection,
  JournalRulesSkeleton,
  JournalSummarySection,
  JournalSummarySkeleton,
} from "@/components/journal/journal-sections";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "ژورنال تصمیم و قواعد شخصی" };

export default function JournalPage() {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">ژورنال تصمیم و قواعد شخصی</h1>
          <p className="text-sm text-muted-foreground">
            تز و شرط ابطال را پیش از معامله قفل کنید، فرآیند را جدا از نتیجه بسنجید و قواعد ریسک را خودکار چک کنید.
          </p>
        </div>
        <Suspense fallback={<JournalNewDecisionActionSkeleton />}>
          <JournalNewDecisionAction />
        </Suspense>
      </div>

      <Suspense fallback={<JournalSummarySkeleton />}>
        <JournalSummarySection />
      </Suspense>

      <Suspense fallback={<JournalRulesSkeleton />}>
        <JournalRulesSection />
      </Suspense>

      <Card>
        <CardHeader>
          <CardTitle>ژورنال تصمیم‌ها</CardTitle>
          <CardDescription>تز، شرط ابطال و پیش‌مرگِ هر تصمیم همراه با ارزیابی فرآیند در برابر نتیجه.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <Suspense fallback={<JournalEntriesBodySkeleton />}>
            <JournalEntriesBody />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}
