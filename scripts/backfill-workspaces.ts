// Gives every existing user a personal workspace. Safe to run more than once.
import { db } from "@/db";
import { user } from "@/db/schema";
import { ensurePersonalWorkspace } from "@/lib/auth/workspace-store";

async function main() {
  const users = await db.select().from(user);
  for (const row of users) {
    const workspaceId = await ensurePersonalWorkspace(row);
    console.log(`${row.username ?? row.id}: ${workspaceId}`);
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
