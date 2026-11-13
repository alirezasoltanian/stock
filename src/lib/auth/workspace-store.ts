import { randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { member, organization } from "@/db/schema";

import { personalWorkspaceFor } from "./workspace";

/** Returns the id of the first workspace the user belongs to, if any. */
export async function findDefaultWorkspaceId(userId: string) {
  const [row] = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
    .limit(1);
  return row?.organizationId ?? null;
}

/** Creates a personal workspace with the user as owner, unless they already belong to one. */
export async function ensurePersonalWorkspace(user: {
  id: string;
  name: string;
  username?: string | null;
}) {
  const existing = await findDefaultWorkspaceId(user.id);
  if (existing) return existing;

  const workspace = personalWorkspaceFor(user);
  const organizationId = randomUUID();
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx.insert(organization).values({ id: organizationId, ...workspace, createdAt: now });
    await tx.insert(member).values({
      id: randomUUID(),
      organizationId,
      userId: user.id,
      role: "owner",
      createdAt: now,
    });
  });

  return organizationId;
}
