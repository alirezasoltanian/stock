import type { Metadata } from "next";
import { PlugIcon, SparklesIcon } from "lucide-react";

import { ConnectorsPanel } from "@/components/settings/connectors-panel";
import { SkillsPanel } from "@/components/settings/skills-panel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { listConnectors } from "@/lib/connectors/service";
import { listSkills } from "@/lib/skills/service";

export const metadata: Metadata = { title: "تنظیمات: اسکیل‌ها و کانکتورهای MCP" };

export default async function SettingsPage() {
  const { ctx, workspace } = await workspaceCtx({ skill: ["read"], connector: ["read"] });
  const canEditSkills = roleCan(workspace.role, { skill: ["write"] });
  const canEditConnectors = roleCan(workspace.role, { connector: ["write"] });

  const [skills, connectors] = await Promise.all([listSkills(ctx), listConnectors(ctx)]);

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold">تنظیمات</h1>
        <p className="text-sm text-muted-foreground">
          مدیریت اسکیل‌های دستیار (`SKILL.md`) و اتصال به سرورهای MCP بیرونی (کدال، بورس ایران و mcpfarsi.ir).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PlugIcon className="size-4" /> کانکتورهای MCP
          </CardTitle>
          <CardDescription>
            ابزارهای هر سرور MCP با کلید رمزنگاری‌شده در سمت سرور اجرا می‌شوند و می‌توانید دسترسی هر ابزار را جداگانه فعال یا غیرفعال کنید.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ConnectorsPanel connectors={connectors} editable={canEditConnectors} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <SparklesIcon className="size-4" /> اسکیل‌ها (`SKILL.md`)
          </CardTitle>
          <CardDescription>
            دستورالعمل‌های نسخه‌بندی‌شده با فهرست ابزارهای مجاز و پشتیبانی از اجرای مستقل (`context: fork`) و ایمپورت/اکسپورت استاندارد.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SkillsPanel skills={skills} editable={canEditSkills} />
        </CardContent>
      </Card>
    </>
  );
}
