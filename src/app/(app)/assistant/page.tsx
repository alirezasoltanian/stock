import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BrainIcon, MessageSquarePlusIcon, SendIcon } from "lucide-react";

import {
  AssistantBaleLinkBody,
  AssistantBaleLinkBodySkeleton,
  AssistantConversationsSection,
  AssistantConversationsSkeleton,
  AssistantMemoryBody,
  AssistantMemoryBodySkeleton,
} from "@/components/assistant/assistant-sections";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "دستیار" };

export default function AssistantPage() {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">دستیار</h1>
          <p className="text-sm text-muted-foreground">هر گفتگو کانتکست خودش را دارد؛ برای موضوع تازه، گفتگوی تازه بسازید.</p>
        </div>
        <Link href="/assistant/new" className={buttonVariants()}>
          <MessageSquarePlusIcon /> گفتگوی تازه
        </Link>
      </div>

      <Suspense fallback={<AssistantConversationsSkeleton />}>
        <AssistantConversationsSection />
      </Suspense>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SendIcon className="size-4" /> اتصال به بات بله
          </CardTitle>
          <CardDescription>
            گفتگوهای مشترک با وب، ارسال متن/ویس/اسکرین‌شات/اکسل، تأیید پیشنهاد با دکمهٔ شیشه‌ای، هشدار کدال و یادآوری بازبینی ژورنال.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<AssistantBaleLinkBodySkeleton />}>
            <AssistantBaleLinkBody />
          </Suspense>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BrainIcon className="size-4" /> حافظهٔ بلندمدت دستیار
          </CardTitle>
          <CardDescription>
            با دستور صریح شما («یادت بمونه...») مستقیم ذخیره می‌شود؛ پیشنهادهای خود دستیار تا تأیید شما وارد حافظهٔ فعال نمی‌شوند.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<AssistantMemoryBodySkeleton />}>
            <AssistantMemoryBody />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}
