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

  return db.transaction(async (tx) => {
    const [insertedOrg] = await tx
      .insert(organization)
      .values({ id: organizationId, ...workspace, createdAt: now })
      .onConflictDoNothing({ target: organization.slug })
      .returning({ id: organization.id });

    if (insertedOrg) {
      await tx.insert(member).values({
        id: randomUUID(),
        organizationId: insertedOrg.id,
        userId: user.id,
        role: "owner",
        createdAt: now,
      });
      return insertedOrg.id;
    }

    const [existingOrg] = await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, workspace.slug))
      .limit(1);
    if (existingOrg) return existingOrg.id;

    const existingMember = await findDefaultWorkspaceId(user.id);
    if (existingMember) return existingMember;
    throw new Error("Could not create or resolve personal workspace.");
  });
}
