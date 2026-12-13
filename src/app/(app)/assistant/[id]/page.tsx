import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AssistantChat } from "@/components/assistant/assistant-chat";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { getConversation, loadMessages } from "@/lib/chat/conversations";

export const metadata: Metadata = { title: "گفتگو با دستیار" };

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const member = { ...ctx, userId: user.id };
  const conversation = await getConversation(member, id).catch(() => null);
  if (!conversation) notFound();
  const messages = await loadMessages(member, id);

  return (
    <div className="-m-4 flex h-[calc(100svh-3.5rem)] flex-col p-4 md:-m-6 md:p-6">
      <AssistantChat id={id} initialMessages={messages} />
    </div>
  );
}
