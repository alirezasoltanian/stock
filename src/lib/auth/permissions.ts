import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, ownerAc } from "better-auth/plugins/organization/access";

const statements = {
  ...defaultStatements,
  portfolio: ["read", "write"],
  proposal: ["read", "approve"],
  skill: ["read", "write"],
  connector: ["read", "write"],
} as const;

export const ac = createAccessControl(statements);

export const roles = {
  owner: ac.newRole({
    ...ownerAc.statements,
    portfolio: ["read", "write"],
    proposal: ["read", "approve"],
    skill: ["read", "write"],
    connector: ["read", "write"],
  }),
  editor: ac.newRole({
    portfolio: ["read", "write"],
    proposal: ["read", "approve"],
    skill: ["read"],
    connector: ["read"],
  }),
  viewer: ac.newRole({
    portfolio: ["read"],
    proposal: ["read"],
    skill: ["read"],
    connector: ["read"],
  }),
};

export type WorkspaceRole = keyof typeof roles;

type Request = { [K in keyof typeof statements]?: (typeof statements)[K][number][] };

export function roleCan(role: WorkspaceRole, request: Request) {
  return roles[role].authorize(request).success;
}
