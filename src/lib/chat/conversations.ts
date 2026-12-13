import type { UIMessage } from "ai";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { chatMessage, conversation } from "@/db/schema";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

type Channel = "web" | "bale";
type MemberCtx = WorkspaceCtx & { userId: string };

const TITLE_WORDS = 8;

function titleFrom(message: UIMessage) {
  const text = message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  const words = text.split(" ");
  return words.length > TITLE_WORDS ? `${words.slice(0, TITLE_WORDS).join(" ")}…` : text;
}

export async function createConversation(ctx: MemberCtx, channel: Channel) {
  const [row] = await ctx.db
    .insert(conversation)
    .values({ organizationId: ctx.organizationId, userId: ctx.userId, originChannel: channel })
    .returning();
  return row;
}

export async function getConversation(ctx: MemberCtx, id: string) {
  const [row] = await ctx.db
    .select()
    .from(conversation)
    .where(and(eq(conversation.id, id), eq(conversation.organizationId, ctx.organizationId), eq(conversation.userId, ctx.userId)));
  if (!row) throw new Error("Conversation not found");
  return row;
}

export async function listConversations(ctx: MemberCtx, limit = 50) {
  return ctx.db
    .select({ id: conversation.id, title: conversation.title, originChannel: conversation.originChannel, updatedAt: conversation.updatedAt })
    .from(conversation)
    .where(and(eq(conversation.organizationId, ctx.organizationId), eq(conversation.userId, ctx.userId)))
    .orderBy(desc(conversation.updatedAt))
    .limit(limit);
}

export async function loadMessages(ctx: MemberCtx, conversationId: string): Promise<UIMessage[]> {
  await getConversation(ctx, conversationId);
  const rows = await ctx.db
    .select()
    .from(chatMessage)
    .where(eq(chatMessage.conversationId, conversationId))
    .orderBy(asc(chatMessage.createdAt), asc(chatMessage.id));
  return rows.map((row) => ({
    id: row.id,
    role: row.role,
    parts: row.parts as UIMessage["parts"],
    ...(row.metadata ? { metadata: row.metadata } : {}),
  }));
}

/** Saves the whole visible transcript; messages already stored are updated in place. */
export async function saveMessages(
  ctx: MemberCtx,
  conversationId: string,
  messages: UIMessage[],
  channel: Channel = "web",
  replacedReplies: string[] = [],
) {
  const current = await getConversation(ctx, conversationId);
  if (messages.length === 0) return;
  const base = Date.now();
  await ctx.db.transaction(async (tx) => {
    if (replacedReplies.length) {
      await tx.delete(chatMessage).where(and(
        eq(chatMessage.conversationId, conversationId),
        eq(chatMessage.role, "assistant"),
        inArray(chatMessage.id, replacedReplies),
      ));
    }
    for (const [index, message] of messages.entries()) {
      await tx
        .insert(chatMessage)
        .values({
          id: message.id,
          conversationId,
          role: message.role,
          parts: message.parts,
          metadata: message.metadata ?? null,
          channel,
          // Keeps insertion order stable when many messages are saved at once.
          createdAt: new Date(base + index),
        })
        .onConflictDoUpdate({
          target: chatMessage.id,
          set: { parts: sql`excluded.parts`, metadata: sql`excluded.metadata` },
          setWhere: eq(chatMessage.conversationId, conversationId),
        });
    }
    const firstUser = messages.find((message) => message.role === "user");
    await tx
      .update(conversation)
      .set({ updatedAt: new Date(), ...(current.title === null && firstUser ? { title: titleFrom(firstUser) } : {}) })
      .where(eq(conversation.id, conversationId));
  });
}
