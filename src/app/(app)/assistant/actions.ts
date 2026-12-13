"use server";

import { redirect } from "next/navigation";

import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { createConversation } from "@/lib/chat/conversations";

export async function startAssistantConversation() {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const created = await createConversation({ ...ctx, userId: user.id }, "web");
  return created.id;
}

export async function newConversationAction() {
  redirect(`/assistant/${await startAssistantConversation()}`);
}
