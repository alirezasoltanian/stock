import { createAuthClient } from "better-auth/react";
import { organizationClient, usernameClient } from "better-auth/client/plugins";

import { ac, roles } from "@/lib/auth/permissions";

export const authClient = createAuthClient({
  plugins: [usernameClient({ displayUsername: false }), organizationClient({ ac, roles })],
});
