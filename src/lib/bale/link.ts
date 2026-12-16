import { randomBytes } from "node:crypto";

import { and, eq, gt, isNull } from "drizzle-orm";

import { baleLink, baleLinkCode, member } from "@/db/schema";
import type { Db } from "@/db/types";
import type { WorkspaceRole } from "@/lib/auth/permissions";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LIFETIME_MS = 10 * 60 * 1000;

export type MemberCtx = { db: Db; organizationId: string; userId: string };

function generateCode(length = 8) {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** Issues a 10-minute one-time code for binding a Bale account to this workspace member. */
export async function createLinkCode(ctx: MemberCtx, now = new Date()) {
  const code = generateCode(8);
  const expiresAt = new Date(now.getTime() + CODE_LIFETIME_MS);
  await ctx.db.insert(baleLinkCode).values({
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    code,
    expiresAt,
    createdAt: now,
  });
  return { code, expiresAt };
}

/** Consumes a one-time code atomically and binds the Bale user to the issuing workspace member. */
export async function redeemLinkCode(
  db: Db,
  input: { code: string; baleUserId: string; baleChatId: string; baleUsername?: string | null },
  now = new Date(),
) {
  const normalized = input.code.trim().toUpperCase();
  if (!normalized) throw new Error("کد اتصال نامعتبر است.");

  return db.transaction(async (tx) => {
    const [consumed] = await tx
      .update(baleLinkCode)
      .set({ usedAt: now })
      .where(and(eq(baleLinkCode.code, normalized), isNull(baleLinkCode.usedAt), gt(baleLinkCode.expiresAt, now)))
      .returning();

    if (!consumed) throw new Error("کد اتصال نامعتبر یا منقضی شده است. از صفحهٔ دستیار در وب کد تازه بگیرید.");

    // Clear any stale binding of the same Bale user before upserting for this member.
    await tx.delete(baleLink).where(eq(baleLink.baleUserId, input.baleUserId));

    const [linked] = await tx
      .insert(baleLink)
      .values({
        organizationId: consumed.organizationId,
        userId: consumed.userId,
        baleUserId: input.baleUserId,
        baleChatId: input.baleChatId,
        baleUsername: input.baleUsername ?? null,
        linkedAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [baleLink.organizationId, baleLink.userId],
        set: {
          baleUserId: input.baleUserId,
          baleChatId: input.baleChatId,
          baleUsername: input.baleUsername ?? null,
          updatedAt: now,
        },
      })
      .returning();

    return linked;
  });
}

export async function getLinkByBaleUser(db: Db, baleUserId: string) {
  const [row] = await db
    .select({
      id: baleLink.id,
      organizationId: baleLink.organizationId,
      userId: baleLink.userId,
      baleUserId: baleLink.baleUserId,
      baleChatId: baleLink.baleChatId,
      baleUsername: baleLink.baleUsername,
      activeConversationId: baleLink.activeConversationId,
      role: member.role,
    })
    .from(baleLink)
    .innerJoin(member, and(eq(member.organizationId, baleLink.organizationId), eq(member.userId, baleLink.userId)))
    .where(eq(baleLink.baleUserId, baleUserId));

  if (!row) return null;
  return { ...row, role: row.role as WorkspaceRole };
}

export async function getLinkForMember(ctx: MemberCtx) {
  const [row] = await ctx.db
    .select()
    .from(baleLink)
    .where(and(eq(baleLink.organizationId, ctx.organizationId), eq(baleLink.userId, ctx.userId)));
  return row ?? null;
}

export async function listWorkspaceBaleLinks(db: Db, organizationId: string) {
  return db.select().from(baleLink).where(eq(baleLink.organizationId, organizationId));
}

export async function unlinkBale(ctx: MemberCtx) {
  await ctx.db
    .delete(baleLink)
    .where(and(eq(baleLink.organizationId, ctx.organizationId), eq(baleLink.userId, ctx.userId)));
}

export async function setActiveConversation(db: Db, linkId: string, conversationId: string | null) {
  await db
    .update(baleLink)
    .set({ activeConversationId: conversationId, updatedAt: new Date() })
    .where(eq(baleLink.id, linkId));
}
