import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { db } from "@/db";
import { member, organization } from "@/db/schema";
import { auth } from "@/lib/auth";
import type { WorkspaceRole } from "@/lib/auth/permissions";
import { findDefaultWorkspaceId } from "@/lib/auth/workspace-store";

/** The signed-in user and the workspace they are working in. Redirects to the login page otherwise. */
export const requireWorkspaceSession = cache(async () => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/");

  const workspaceId =
    session.session.activeOrganizationId ?? (await findDefaultWorkspaceId(session.user.id));
  if (!workspaceId) redirect("/");

  const [row] = await db
    .select({ id: organization.id, name: organization.name, role: member.role })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(and(eq(member.userId, session.user.id), eq(member.organizationId, workspaceId)))
    .limit(1);
  if (!row) redirect("/");

  return {
    user: session.user,
    workspace: { id: row.id, name: row.name, role: row.role as WorkspaceRole },
  };
});
