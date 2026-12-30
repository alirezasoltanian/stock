import { headers } from "next/headers";

import { AiProvidersPanel } from "@/components/settings/ai-providers-panel";
import { ConnectorsPanel } from "@/components/settings/connectors-panel";
import { McpServerPanel } from "@/components/settings/mcp-server-panel";
import { SkillsPanel } from "@/components/settings/skills-panel";
import { Skeleton } from "@/components/ui/skeleton";
import { getDefaultAiSummary, listAiProviderProfiles } from "@/lib/ai/providers";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { listConnectors } from "@/lib/connectors/service";
import { listMcpAccessTokens } from "@/lib/mcp-server/tokens";
import { listSkills } from "@/lib/skills/service";

async function resolveMcpEndpointUrl(): Promise<string> {
  const hdrs = await headers();
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host");
  const proto = hdrs.get("x-forwarded-proto") ?? (host?.startsWith("localhost") || host?.startsWith("127.0.0.1") ? "http" : "https");
  if (host) return `${proto}://${host}/api/mcp`;
  return "/api/mcp";
}

export async function McpServerSection() {
  const { ctx, workspace } = await workspaceCtx({ skill: ["read"], connector: ["read"] });
  const canEditConnectors = roleCan(workspace.role, { connector: ["write"] });
  const [mcpTokens, endpointUrl] = await Promise.all([listMcpAccessTokens(ctx), resolveMcpEndpointUrl()]);

  return <McpServerPanel endpointUrl={endpointUrl} tokens={mcpTokens} editable={canEditConnectors} />;
}

export async function AiProvidersSection() {
  const { ctx, workspace } = await workspaceCtx({ skill: ["read"], connector: ["read"] });
  const canEditConnectors = roleCan(workspace.role, { connector: ["write"] });
  const aiProfiles = await listAiProviderProfiles(ctx);
  const defaultAi = getDefaultAiSummary();

  return <AiProvidersPanel defaultAi={defaultAi} profiles={aiProfiles} editable={canEditConnectors} />;
}

export async function ConnectorsSection() {
  const { ctx, workspace } = await workspaceCtx({ skill: ["read"], connector: ["read"] });
  const canEditConnectors = roleCan(workspace.role, { connector: ["write"] });
  const connectors = await listConnectors(ctx);

  return <ConnectorsPanel connectors={connectors} editable={canEditConnectors} />;
}

export async function SkillsSection() {
  const { ctx, workspace } = await workspaceCtx({ skill: ["read"], connector: ["read"] });
  const canEditSkills = roleCan(workspace.role, { skill: ["write"] });
  const skills = await listSkills(ctx);

  return <SkillsPanel skills={skills} editable={canEditSkills} />;
}

export function SettingsPanelBodySkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton className="h-10 w-full rounded-md" />
      <Skeleton className="h-10 w-full rounded-md" />
    </div>
  );
}
