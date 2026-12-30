import type { Metadata } from "next";
import { Suspense } from "react";

import { ConversationSection, ConversationSkeleton } from "@/components/assistant/conversation-section";

export const metadata: Metadata = { title: "گفتگو با دستیار" };

export default function ConversationPage({ params }: PageProps<"/assistant/[id]">) {
  return (
    <div className="-m-4 flex h-[calc(100svh-3.5rem)] flex-col p-4 md:-m-6 md:p-6">
      <Suspense fallback={<ConversationSkeleton />}>
        {params.then(({ id }) => (
          <ConversationSection id={id} />
        ))}
      </Suspense>
    </div>
  );
}
