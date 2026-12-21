import type { Metadata } from "next";

import { AssistantChat } from "@/components/assistant/assistant-chat";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";

export const metadata: Metadata = { title: "گفتگوی تازه" };

export default async function NewConversationPage() {
  await workspaceCtx({ portfolio: ["read"] });
  const id = crypto.randomUUID();

  return (
    <div className="-m-4 flex h-[calc(100svh-3.5rem)] flex-col p-4 md:-m-6 md:p-6">
      <AssistantChat id={id} initialMessages={[]} />
    </div>
  );
}
