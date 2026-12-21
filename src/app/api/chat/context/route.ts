import { NextResponse } from "next/server";

import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { listInboxChannels } from "@/lib/channels/service";
import type { ComposerContextPayload } from "@/lib/chat/directives";
import { optionalContext } from "@/lib/chat/optional-context";
import { listConnectors } from "@/lib/connectors/service";
import { listAccounts, listPortfolios } from "@/lib/portfolio/service";
import { listSkills } from "@/lib/skills/service";

export async function GET() {
  const { ctx } = await workspaceCtx({ portfolio: ["read"] });
  const [skills, connectors, portfolios, accounts, channels] = await Promise.all([
    optionalContext(listSkills(ctx), []),
    optionalContext(listConnectors(ctx), []),
    listPortfolios(ctx),
    listAccounts(ctx),
    optionalContext(listInboxChannels(ctx), []),
  ]);

  const payload: ComposerContextPayload = {
    skills: skills
      .filter((s) => s.enabled && s.userInvocable)
      .map((s) => ({
        name: s.name,
        description: s.description,
        argumentHint: s.argumentHint,
      })),
    connectors: connectors
      .filter((c) => c.enabled)
      .map((c) => ({
        slug: c.slug,
        name: c.name,
        toolCount: c.discoveredTools.length,
      })),
    portfolios: portfolios.map((p) => ({
      id: p.id,
      name: p.name,
    })),
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.label ? `${a.label} (${a.brokerName})` : `${a.brokerName} — ${a.holderName}`,
      brokerName: a.brokerName ?? null,
    })),
    channels: channels
      .filter((ch) => ch.active)
      .map((ch) => ({
        id: ch.id,
        title: ch.title,
        handle: ch.username ?? "",
      })),
  };

  return NextResponse.json(payload);
}
