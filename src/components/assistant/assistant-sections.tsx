import Link from "next/link";

import { BaleLinkCard } from "@/components/assistant/bale-link-card";
import { MemoryPanel } from "@/components/assistant/memory-panel";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { getLinkForMember } from "@/lib/bale/link";
import { listConversations } from "@/lib/chat/conversations";
import { tehranDate } from "@/lib/dates";
import { formatJalali } from "@/lib/format";
import { listMemories } from "@/lib/memory/service";

export async function AssistantConversationsSection() {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const conversations = await listConversations({ ...ctx, userId: user.id });
  if (conversations.length === 0) return null;

  return (
    <Card>
      <CardContent className="grid divide-y">
        {conversations.map((item) => (
          <Link key={item.id} href={`/assistant/${item.id}`} className="flex items-center justify-between gap-3 py-3 hover:text-foreground">
            <span className="truncate">{item.title ?? "گفتگوی بی‌نام"}</span>
            <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {item.originChannel === "bale" && <Badge variant="outline">بله</Badge>}
              {formatJalali(tehranDate(item.updatedAt))}
            </span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

export async function AssistantBaleLinkBody() {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const baleLink = await getLinkForMember({ ...ctx, userId: user.id });

  return <BaleLinkCard linked={baleLink ? { baleUserId: baleLink.baleUserId, baleUsername: baleLink.baleUsername } : null} />;
}

export async function AssistantMemoryBody() {
  const { ctx, workspace } = await workspaceCtx({ portfolio: ["read"] });
  const editable = roleCan(workspace.role, { portfolio: ["write"] });
  const [activeMemories, pendingMemories] = await Promise.all([
    listMemories(ctx, "active"),
    listMemories(ctx, "pending"),
  ]);

  return (
    <MemoryPanel
      editable={editable}
      active={activeMemories.map((m) => ({ id: m.id, category: m.category, source: m.source, content: m.content, reason: m.reason }))}
      pending={pendingMemories.map((m) => ({ id: m.id, category: m.category, source: m.source, content: m.content, reason: m.reason }))}
    />
  );
}

export function AssistantConversationsSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardContent className="grid divide-y py-2">
        <div className="flex items-center justify-between py-3">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-3.5 w-20" />
        </div>
        <div className="flex items-center justify-between py-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3.5 w-20" />
        </div>
      </CardContent>
    </Card>
  );
}

export function AssistantBaleLinkBodySkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton className="h-9 w-64 rounded-md" />
    </div>
  );
}

export function AssistantMemoryBodySkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton className="h-10 w-full rounded-md" />
      <Skeleton className="h-10 w-full rounded-md" />
    </div>
  );
}
