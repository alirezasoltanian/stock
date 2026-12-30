import type { Metadata } from "next";
import { Suspense } from "react";

import {
  ChannelsDashboardSection,
  ChannelsDashboardSkeleton,
  ChannelsHeaderActions,
  ChannelsHeaderActionsSkeleton,
} from "@/components/channels/channels-sections";

export const metadata: Metadata = { title: "کانال‌ها و شاخه‌های آزمایشی" };

export default function ChannelsPage() {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">کانال‌ها و شاخه‌های آزمایشی</h1>
          <p className="text-sm text-muted-foreground">
            اینباکس تلگرام و بله (پشتیبان)، کارنامهٔ بی‌طرفانهٔ تحلیلگران و درخت گیتی شاخه‌های What-If برای سنجش سیگنال‌ها پیش از ادغام در `main`.
          </p>
        </div>
        <Suspense fallback={<ChannelsHeaderActionsSkeleton />}>
          <ChannelsHeaderActions />
        </Suspense>
      </div>

      <Suspense fallback={<ChannelsDashboardSkeleton />}>
        <ChannelsDashboardSection />
      </Suspense>
    </>
  );
}
