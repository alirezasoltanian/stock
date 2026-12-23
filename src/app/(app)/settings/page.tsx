import type { Metadata } from "next";
import { headers } from "next/headers";
import { CpuIcon, KeyRoundIcon, PlugIcon, SparklesIcon } from "lucide-react";

import { AiProvidersPanel } from "@/components/settings/ai-providers-panel";
import { ConnectorsPanel } from "@/components/settings/connectors-panel";
import { McpServerPanel } from "@/components/settings/mcp-server-panel";
import { SkillsPanel } from "@/components/settings/skills-panel";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDefaultAiSummary, listAiProviderProfiles } from "@/lib/ai/providers";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { listConnectors } from "@/lib/connectors/service";
import { listMcpAccessTokens } from "@/lib/mcp-server/tokens";
import { listSkills } from "@/lib/skills/service";

export const metadata: Metadata = { title: "تنظیمات: سرور MCP، مدل‌های چت، کانکتورها و اسکیل‌ها" };

async function resolveMcpEndpointUrl(): Promise<string> {
  const hdrs = await headers();
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host");
  const proto = hdrs.get("x-forwarded-proto") ?? (host?.startsWith("localhost") || host?.startsWith("127.0.0.1") ? "http" : "https");
  if (host) return `${proto}://${host}/api/mcp`;
  return "/api/mcp";
}

export default async function SettingsPage() {
  const { ctx, workspace } = await workspaceCtx({ skill: ["read"], connector: ["read"] });
  const canEditSkills = roleCan(workspace.role, { skill: ["write"] });
  const canEditConnectors = roleCan(workspace.role, { connector: ["write"] });

  const [skills, connectors, mcpTokens, aiProfiles, endpointUrl] = await Promise.all([
    listSkills(ctx),
    listConnectors(ctx),
    listMcpAccessTokens(ctx),
    listAiProviderProfiles(ctx),
    resolveMcpEndpointUrl(),
  ]);
  const defaultAi = getDefaultAiSummary();

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold">تنظیمات</h1>
        <p className="text-sm text-muted-foreground">
          اتصال ChatGPT و کلاینت‌های MCP به این سایت، انتخاب مدل/ارائه‌دهندهٔ چت داخلی، کانکتورهای MCP بیرونی و اسکیل‌ها (`SKILL.md`).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRoundIcon className="size-4" /> اتصال ChatGPT و کلاینت‌های MCP (سرور MCP سایت)
          </CardTitle>
          <CardDescription>
            با ساخت توکن دسترسی، می‌توانید مستقیم از ChatGPT Desktop (پلن Plus/Pro)، Codex یا Cursor به پرتفوی، دفتر کل، قواعد معاملاتی، حافظه، اسکیل‌ها و کدال این فضای کاری وصل شوید.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <McpServerPanel endpointUrl={endpointUrl} tokens={mcpTokens} editable={canEditConnectors} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CpuIcon className="size-4" /> موتور چت و مدل‌های هوش مصنوعی
          </CardTitle>
          <CardDescription>
            انتخاب کنید چت داخلی سایت از گیت‌وی پیش‌فرض سرور استفاده کند یا مدل/ارائه‌دهندهٔ دلخواه (مثلاً مدل‌های فرانتیر روی گیت‌وی، AvalAI یا OpenRouter).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AiProvidersPanel defaultAi={defaultAi} profiles={aiProfiles} editable={canEditConnectors} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PlugIcon className="size-4" /> کانکتورهای MCP بیرونی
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
