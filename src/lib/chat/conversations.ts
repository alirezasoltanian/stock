import type { UIMessage } from "ai";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { messageSources } from "@/lib/channels/citations";
import { channelCitation, channelItem, chatMessage, conversation } from "@/db/schema";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

type Channel = "web" | "bale";
type MemberCtx = WorkspaceCtx & { userId: string };

const TITLE_WORDS = 8;

export function provisionalTitleFrom(message: UIMessage) {
  const text = message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  const words = text.split(" ");
  return words.length > TITLE_WORDS ? `${words.slice(0, TITLE_WORDS).join(" ")}…` : text;
}

export async function createConversation(
  ctx: MemberCtx,
  channel: Channel,
  options?: { id?: string; title?: string | null },
) {
  const [row] = await ctx.db
    .insert(conversation)
    .values({
      ...(options?.id ? { id: options.id } : {}),
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      originChannel: channel,
      ...(options?.title !== undefined ? { title: options.title } : {}),
    })
    .returning();
  return row;
}

export async function findConversationAccess(ctx: MemberCtx, id: string): Promise<"owned" | "missing" | "forbidden"> {
  const [row] = await ctx.db
    .select({ organizationId: conversation.organizationId, userId: conversation.userId })
    .from(conversation)
    .where(eq(conversation.id, id));
  if (!row) return "missing";
  return row.organizationId === ctx.organizationId && row.userId === ctx.userId ? "owned" : "forbidden";
}

export async function updateConversationTitle(ctx: MemberCtx, id: string, title: string) {
  await ctx.db
    .update(conversation)
    .set({ title })
    .where(and(eq(conversation.id, id), eq(conversation.organizationId, ctx.organizationId), eq(conversation.userId, ctx.userId)));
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

export async function loadMessages(ctx: MemberCtx, conversationId: string, limit = 500): Promise<UIMessage[]> {
  await getConversation(ctx, conversationId);
  const rows = await ctx.db
    .select()
    .from(chatMessage)
    .where(eq(chatMessage.conversationId, conversationId))
    .orderBy(desc(chatMessage.createdAt), desc(chatMessage.id))
    .limit(limit);
  rows.reverse();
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
    const saved = await tx
      .insert(chatMessage)
      .values(
        messages.map((message, index) => ({
          id: message.id,
          conversationId,
          role: message.role,
          parts: message.parts,
          metadata: message.metadata ?? null,
          channel,
          // Keeps insertion order stable when many messages are saved at once.
          createdAt: new Date(base + index),
        })),
      )
      .onConflictDoUpdate({
        target: chatMessage.id,
        set: { parts: sql`excluded.parts`, metadata: sql`excluded.metadata` },
        setWhere: eq(chatMessage.conversationId, conversationId),
      })
      .returning({ id: chatMessage.id });

    const savedIds = new Set(saved.map((row) => row.id));
    const savedAssistantMessages = messages.filter((m) => m.role === "assistant" && savedIds.has(m.id));
    if (savedAssistantMessages.length > 0) {
      const assistantIds = savedAssistantMessages.map((m) => m.id);
      await tx.delete(channelCitation).where(inArray(channelCitation.messageId, assistantIds));
      const citedByMessage = new Map<string, string[]>();
      const allCitedIds = new Set<string>();
      for (const message of savedAssistantMessages) {
        const ids = [...messageSources(message).cited];
        if (ids.length > 0) {
          citedByMessage.set(message.id, ids);
          for (const id of ids) allCitedIds.add(id);
        }
      }
      if (allCitedIds.size > 0) {
        const validRows = await tx
          .select({ itemId: channelItem.id })
          .from(channelItem)
          .where(and(eq(channelItem.organizationId, ctx.organizationId), inArray(channelItem.id, [...allCitedIds])));
        const validItemIds = new Set(validRows.map((row) => row.itemId));
        const citationRows: { messageId: string; itemId: string }[] = [];
        for (const [messageId, ids] of citedByMessage) {
          for (const itemId of ids) {
            if (validItemIds.has(itemId)) citationRows.push({ messageId, itemId });
          }
        }
        if (citationRows.length > 0) {
          await tx.insert(channelCitation).values(citationRows);
        }
      }
    }

    const firstUser = messages.find((message) => message.role === "user");
    await tx
      .update(conversation)
      .set({ updatedAt: new Date(), ...(current.title === null && firstUser ? { title: provisionalTitleFrom(firstUser) } : {}) })
      .where(eq(conversation.id, conversationId));
  });
}
