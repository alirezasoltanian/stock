import { notFound } from "next/navigation";

import { AssistantChat } from "@/components/assistant/assistant-chat";
import { Skeleton } from "@/components/ui/skeleton";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { getConversation, loadMessages } from "@/lib/chat/conversations";

export async function ConversationSection({ id }: { id: string }) {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const member = { ...ctx, userId: user.id };
  const conversation = await getConversation(member, id).catch(() => null);
  if (!conversation) notFound();
  const messages = await loadMessages(member, id);

  return <AssistantChat id={id} initialMessages={messages} />;
}

export function ConversationSkeleton() {
  return (
    <div className="flex flex-1 flex-col justify-between gap-4" aria-hidden="true">
      <div className="space-y-4">
        <Skeleton className="h-14 w-2/3 rounded-xl" />
        <Skeleton className="ms-auto h-12 w-1/2 rounded-xl" />
        <Skeleton className="h-20 w-3/4 rounded-xl" />
      </div>
      <Skeleton className="h-12 w-full rounded-xl" />
    </div>
  );
}
