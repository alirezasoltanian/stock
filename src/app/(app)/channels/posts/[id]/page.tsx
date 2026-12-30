import Link from "next/link";
import { Suspense } from "react";
import { ArrowRightIcon } from "lucide-react";

import { ChannelPostSection, ChannelPostSkeleton } from "@/components/channels/channel-post-section";
import { buttonVariants } from "@/components/ui/button-variants";

export default function ChannelPostPage({ params }: PageProps<"/channels/posts/[id]">) {
  return (
    <div className="mx-auto grid max-w-4xl gap-5" dir="rtl">
      <div className="flex items-center justify-between gap-2">
        <Link href="/channels" className={buttonVariants({ variant: "outline", size: "sm" })}>
          <ArrowRightIcon /> بازگشت به کانال‌ها
        </Link>
      </div>

      <Suspense fallback={<ChannelPostSkeleton />}>
        {params.then(({ id }) => (
          <ChannelPostSection id={id} />
        ))}
      </Suspense>
    </div>
  );
}
