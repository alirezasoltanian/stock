"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { ForbiddenError, workspaceCtx } from "@/lib/auth/workspace-ctx";
import { createLinkCode, unlinkBale } from "@/lib/bale/link";
import { createConversation } from "@/lib/chat/conversations";
import { decideMemory, deleteMemory, saveMemory } from "@/lib/memory/service";

export type MemoryActionResult = { ok: true } | { ok: false; error: string };

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof ForbiddenError) return { ok: false, error: error.message };
  if (error instanceof z.ZodError) return { ok: false, error: "ورودی‌ها کامل یا درست نیستند." };
  console.error("[memory action]", error);
  return { ok: false, error: (error as Error).message || "کار انجام نشد." };
}

export async function startAssistantConversation() {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const created = await createConversation({ ...ctx, userId: user.id }, "web");
  return created.id;
}

export async function newConversationAction() {
  redirect(`/assistant/${await startAssistantConversation()}`);
}

const addMemorySchema = z.object({
  content: z.string().trim().min(3).max(400),
  category: z.enum(["strategy", "risk", "preference", "fact", "watchlist"]),
});

export async function addMemoryAction(input: z.input<typeof addMemorySchema>): Promise<MemoryActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const data = addMemorySchema.parse(input);
    await saveMemory(ctx, { content: data.content, category: data.category, source: "manual" });
    revalidatePath("/assistant");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function decideMemoryAction(input: { memoryId: string; decision: "approve" | "dismiss" }): Promise<MemoryActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    const memoryId = z.uuid().parse(input.memoryId);
    const decision = z.enum(["approve", "dismiss"]).parse(input.decision);
    await decideMemory(ctx, memoryId, decision);
    revalidatePath("/assistant");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteMemoryAction(input: { memoryId: string }): Promise<MemoryActionResult> {
  try {
    const { ctx } = await workspaceCtx({ portfolio: ["write"] });
    await deleteMemory(ctx, z.uuid().parse(input.memoryId));
    revalidatePath("/assistant");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function generateBaleLinkCodeAction(): Promise<
  { ok: true; code: string; expiresAt: string } | { ok: false; error: string }
> {
  try {
    const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
    const issued = await createLinkCode({ ...ctx, userId: user.id });
    return { ok: true, code: issued.code, expiresAt: issued.expiresAt.toISOString() };
  } catch (error) {
    return failure(error);
  }
}

export async function unlinkBaleAction(): Promise<MemoryActionResult> {
  try {
    const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
    await unlinkBale({ ...ctx, userId: user.id });
    revalidatePath("/assistant");
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
