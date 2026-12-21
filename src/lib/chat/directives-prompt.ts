import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { getSkillByName } from "@/lib/skills/service";

import { BUILTIN_SLASH_COMMANDS, type ChatDirectives } from "./directives";

export async function buildDirectivesPrompt(
  ctx: WorkspaceCtx,
  directives: ChatDirectives | undefined,
): Promise<string> {
  if (!directives) return "";
  const sections: string[] = [];

  if (directives.skills?.length) {
    const loaded = await Promise.all(
      directives.skills.map((name) => getSkillByName(ctx, name)),
    );
    const activeSkills = loaded.filter(
      (s): s is NonNullable<typeof s> => Boolean(s && s.enabled && s.userInvocable),
    );
    if (activeSkills.length > 0) {
      const blocks = activeSkills.map(
        (s) => `### اسکیل انتخاب‌شده توسط کاربر: /${s.name}\nتوضیح: ${s.description}\n${s.body}`,
      );
      sections.push(
        `کاربر صریحاً این اسکیل(ها) را برای این پیام انتخاب کرده است؛ دستورالعمل آن‌ها را دقیق اجرا کن:\n\n${blocks.join("\n\n")}`,
      );
    }
  }

  if (directives.commands?.length) {
    const instructions = directives.commands
      .map((id) => BUILTIN_SLASH_COMMANDS.find((c) => c.id === id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c?.promptInstruction))
      .map((c) => `- /${c.label}: ${c.promptInstruction}`);
    if (instructions.length > 0) {
      sections.push(`دستورهای سریع انتخاب‌شده توسط کاربر:\n${instructions.join("\n")}`);
    }
  }

  const contextLines: string[] = [];

  if (directives.connectors?.length) {
    const list = directives.connectors.map((c) => `${c.name} (پیشوند ابزارها: mcp_${c.slug}_)`).join("، ");
    contextLines.push(`- کانکتورهای MCP مورد اشاره کاربر: ${list} — در صورت مرتبط بودن، ابزارهای همین کانکتور(ها) را در اولویت قرار بده.`);
  }
  if (directives.symbols?.length) {
    const list = directives.symbols
      .map((s) => `${s.symbol}${s.name ? ` (${s.name})` : ""} [insCode=${s.insCode}]`)
      .join("، ");
    contextLines.push(`- نمادهای مورد اشاره کاربر: ${list}`);
  }
  if (directives.portfolios?.length) {
    const list = directives.portfolios.map((p) => `${p.name} [id=${p.id}]`).join("، ");
    contextLines.push(`- پورتفولیوهای مورد اشاره کاربر: ${list}`);
  }
  if (directives.accounts?.length) {
    const list = directives.accounts.map((a) => `${a.name} [id=${a.id}]`).join("، ");
    contextLines.push(`- حساب‌های کارگزاری مورد اشاره کاربر: ${list}`);
  }
  if (directives.channels?.length) {
    const list = directives.channels.map((ch) => `${ch.title} [id=${ch.id}]`).join("، ");
    contextLines.push(`- کانال‌های بورسی مورد اشاره کاربر: ${list} — برای بررسی آن‌ها از channel_feed یا channel_scorecard استفاده کن.`);
  }
  if (directives.includeRules) {
    contextLines.push("- کاربر به «قواعد شخصی» اشاره کرده است؛ حتماً check_trade_rules را اجرا و گزارش کن.");
  }
  if (directives.includeMemory) {
    contextLines.push("- کاربر به «حافظهٔ دستیار» اشاره کرده است؛ در صورت نیاز از list_memories برای مرور دقیق‌تر استفاده کن.");
  }

  if (contextLines.length > 0) {
    sections.push(`منابع و زمینهٔ انتخاب‌شده با @ توسط کاربر:\n${contextLines.join("\n")}`);
  }

  return sections.join("\n\n");
}
