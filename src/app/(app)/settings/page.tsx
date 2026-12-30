import type { Metadata } from "next";
import { Suspense } from "react";
import { CpuIcon, KeyRoundIcon, PlugIcon, SparklesIcon } from "lucide-react";

import {
  AiProvidersSection,
  ConnectorsSection,
  McpServerSection,
  SettingsPanelBodySkeleton,
  SkillsSection,
} from "@/components/settings/settings-sections";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "تنظیمات: سرور MCP، مدل‌های چت، کانکتورها و اسکیل‌ها" };

export default function SettingsPage() {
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
          <Suspense fallback={<SettingsPanelBodySkeleton />}>
            <McpServerSection />
          </Suspense>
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
          <Suspense fallback={<SettingsPanelBodySkeleton />}>
            <AiProvidersSection />
          </Suspense>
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
          <Suspense fallback={<SettingsPanelBodySkeleton />}>
            <ConnectorsSection />
          </Suspense>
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
          <Suspense fallback={<SettingsPanelBodySkeleton />}>
            <SkillsSection />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}
