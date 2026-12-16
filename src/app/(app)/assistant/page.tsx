import type { Metadata } from "next";
import Link from "next/link";
import { BrainIcon, MessageSquarePlusIcon, SendIcon } from "lucide-react";

import { BaleLinkCard } from "@/components/assistant/bale-link-card";
import { MemoryPanel } from "@/components/assistant/memory-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { getLinkForMember } from "@/lib/bale/link";
import { listConversations } from "@/lib/chat/conversations";
import { tehranDate } from "@/lib/dates";
import { formatJalali } from "@/lib/format";
import { listMemories } from "@/lib/memory/service";

import { newConversationAction } from "./actions";

export const metadata: Metadata = { title: "دستیار" };

export default async function AssistantPage() {
  const { ctx, user, workspace } = await workspaceCtx({ portfolio: ["read"] });
  const editable = roleCan(workspace.role, { portfolio: ["write"] });
  const [conversations, activeMemories, pendingMemories, baleLink] = await Promise.all([
    listConversations({ ...ctx, userId: user.id }),
    listMemories(ctx, "active"),
    listMemories(ctx, "pending"),
    getLinkForMember({ ...ctx, userId: user.id }),
  ]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">دستیار</h1>
          <p className="text-sm text-muted-foreground">هر گفتگو کانتکست خودش را دارد؛ برای موضوع تازه، گفتگوی تازه بسازید.</p>
        </div>
        <form action={newConversationAction}>
          <Button type="submit">
            <MessageSquarePlusIcon /> گفتگوی تازه
          </Button>
        </form>
      </div>
      {conversations.length > 0 && (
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
      )}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SendIcon className="size-4" /> اتصال به بات بله
          </CardTitle>
          <CardDescription>
            گفتگوهای مشترک با وب، ارسال متن/ویس/اسکرین‌شات/اکسل، تأیید پیشنهاد با دکمهٔ شیشه‌ای، هشدار کدال و یادآوری بازبینی ژورنال.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BaleLinkCard linked={baleLink ? { baleUserId: baleLink.baleUserId, baleUsername: baleLink.baleUsername } : null} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BrainIcon className="size-4" /> حافظهٔ بلندمدت دستیار
          </CardTitle>
          <CardDescription>
            با دستور صریح شما («یادت بمونه...») مستقیم ذخیره می‌شود؛ پیشنهادهای خود دستیار تا تأیید شما وارد حافظهٔ فعال نمی‌شوند.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MemoryPanel
            editable={editable}
            active={activeMemories.map((m) => ({ id: m.id, category: m.category, source: m.source, content: m.content, reason: m.reason }))}
            pending={pendingMemories.map((m) => ({ id: m.id, category: m.category, source: m.source, content: m.content, reason: m.reason }))}
          />
        </CardContent>
      </Card>
    </>
  );
}
