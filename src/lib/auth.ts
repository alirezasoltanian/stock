import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { organization, username } from "better-auth/plugins";

import { db } from "@/db";
import * as schema from "@/db/schema";
import { ac, roles } from "@/lib/auth/permissions";
import { ensurePersonalWorkspace, findDefaultWorkspaceId } from "@/lib/auth/workspace-store";
import { readAuthEnv } from "@/lib/env";

const { signupEnabled, trustedOrigins } = readAuthEnv();

export const auth = betterAuth({
  advanced: {
    cookiePrefix: "stock-auth",
  },
  trustedOrigins,
  session: process.env.NODE_ENV === "development" ? { expiresIn: 60 * 60 * 24 * 90 } : undefined,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: !signupEnabled,
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await ensurePersonalWorkspace(user as typeof user & { username?: string | null });
        },
      },
    },
    session: {
      create: {
        before: async (session) => ({
          data: {
            ...session,
            activeOrganizationId: await findDefaultWorkspaceId(session.userId),
          },
        }),
      },
    },
  },
  plugins: [
    username({
      displayUsername: false,
      immutableUsername: true,
    }),
    organization({
      ac,
      roles,
      creatorRole: "owner",
      allowUserToCreateOrganization: false,
    }),
  ],
});
