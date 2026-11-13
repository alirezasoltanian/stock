import { db } from "@/db";
import { roleCan } from "@/lib/auth/permissions";
import { requireWorkspaceSession } from "@/lib/auth/session";
import type { WorkspaceCtx } from "@/lib/portfolio/service";

export class ForbiddenError extends Error {
  constructor() {
    super("شما اجازه‌ی این کار را در این فضای کاری ندارید.");
    this.name = "ForbiddenError";
  }
}

/** The current workspace context, checked against the permission the caller needs. */
export async function workspaceCtx(need: Parameters<typeof roleCan>[1] = { portfolio: ["read"] }) {
  const { user, workspace } = await requireWorkspaceSession();
  if (!roleCan(workspace.role, need)) throw new ForbiddenError();
  const ctx: WorkspaceCtx = { db, organizationId: workspace.id, userId: user.id };
  return { ctx, user, workspace };
}
