import type { ModelRole } from "@/lib/ai/models";

export type SkillContextMode = "inline" | "fork";

export type SkillDefinition = {
  name: string;
  description: string;
  body: string;
  disableModelInvocation: boolean;
  userInvocable: boolean;
  allowedTools: string[];
  modelRole: ModelRole | null;
  argumentHint: string | null;
  contextMode: SkillContextMode;
};

const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]{1,48}$/;
const MODEL_ROLES = new Set<string>(["agent", "vision", "light"]);

const unquote = (raw: string) => {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

const toBool = (raw: string | undefined, fallback: boolean) => {
  if (raw === undefined) return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  return fallback;
};

/** Parses Agent Skills SKILL.md format (YAML frontmatter + markdown body, no executable scripts). */
export function parseSkillMarkdown(raw: string): SkillDefinition {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(normalized);
  if (!match) {
    throw new Error("فرمت SKILL.md باید با بلوک frontmatter بین --- شروع شود.");
  }

  const [, frontmatter, bodyRaw] = match;
  const fields: Record<string, string> = {};
  const listValues: Record<string, string[]> = {};
  let currentListKey: string | null = null;

  for (const rawLine of frontmatter.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const itemMatch = /^\s+-\s+(.+)$/.exec(line);
    if (itemMatch && currentListKey) {
      listValues[currentListKey] = [...(listValues[currentListKey] ?? []), unquote(itemMatch[1])];
      continue;
    }
    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const value = kv[2].trim();
    if (value === "") {
      currentListKey = key;
      listValues[key] = listValues[key] ?? [];
    } else {
      currentListKey = null;
      fields[key] = unquote(value);
    }
  }

  const name = (fields.name ?? "").trim();
  if (!SKILL_NAME_RE.test(name)) {
    throw new Error("نام اسکیل (name) باید با حروف کوچک انگلیسی، عدد، خط تیره یا زیرخط باشد (۲ تا ۴۹ کاراکتر).");
  }
  const description = (fields.description ?? "").trim();
  if (!description) throw new Error("فیلد description در frontmatter الزامی است.");
  const body = bodyRaw.trim();
  if (!body) throw new Error("متن دستورالعمل اسکیل خالی است.");

  const allowedTools = listValues["allowed-tools"]?.length
    ? listValues["allowed-tools"].filter(Boolean)
    : (fields["allowed-tools"] ?? "")
        .split(/[،,]/)
        .map((item) => item.trim())
        .filter(Boolean);

  const rawModel = fields.model?.trim().toLowerCase();
  const modelRole = rawModel && MODEL_ROLES.has(rawModel) ? (rawModel as ModelRole) : null;
  const rawContext = fields.context?.trim().toLowerCase();
  const contextMode: SkillContextMode = rawContext === "fork" ? "fork" : "inline";

  return {
    name,
    description,
    body,
    disableModelInvocation: toBool(fields["disable-model-invocation"], false),
    userInvocable: toBool(fields["user-invocable"], true),
    allowedTools,
    modelRole,
    argumentHint: fields["argument-hint"]?.trim() || null,
    contextMode,
  };
}

/** Exports a skill to standard Agent Skills SKILL.md format. */
export function exportSkillMarkdown(skill: SkillDefinition): string {
  const lines = ["---", `name: ${skill.name}`, `description: ${skill.description}`];
  if (skill.disableModelInvocation) lines.push("disable-model-invocation: true");
  if (!skill.userInvocable) lines.push("user-invocable: false");
  if (skill.allowedTools.length > 0) {
    lines.push("allowed-tools:");
    for (const tool of skill.allowedTools) lines.push(`  - ${tool}`);
  }
  if (skill.modelRole) lines.push(`model: ${skill.modelRole}`);
  if (skill.argumentHint) lines.push(`argument-hint: ${skill.argumentHint}`);
  if (skill.contextMode === "fork") lines.push("context: fork");
  lines.push("---", "", skill.body.trim(), "");
  return lines.join("\n");
}

export const BUILTIN_SKILL_PRESETS: SkillDefinition[] = [
  {
    name: "skill-creator",
    description: "طراحی و نوشتن اسکیل جدید با فرمت استاندارد SKILL.md مطابق قواعد دستیار بورس",
    disableModelInvocation: false,
    userInvocable: true,
    allowedTools: ["list_memories", "list_journal_entries"],
    modelRole: "agent",
    argumentHint: "موضوع اسکیل جدید",
    contextMode: "inline",
    body: `# اسکیلِ اسکیل‌ساز

وقتی عضو می‌خواهد یک اسکیل تازه برای تحلیل یا روال شخصی بسازد:
1. هدف دقیق، ابزارهای مجاز (\`allowed-tools\`) و اینکه اسکیل باید \`inline\` باشد یا \`fork\` (برای گزارش‌های مستقل و سنگین) را مشخص کن.
2. خروجی را در قالب یک فایل استاندارد \`SKILL.md\` (با frontmatter شامل \`name\`، \`description\`، \`allowed-tools\`، \`context\`) بنویس تا عضو بتواند مستقیم در صفحهٔ «تنظیمات ← اسکیل‌ها» ایمپورتش کند.
3. هرگز کد اجرایی یا اسکریپت داخل اسکیل ننویس؛ تمام محاسبه‌ها فقط از طریق ابزارهای قطعی دستیار انجام می‌شوند.`,
  },
  {
    name: "codal-monthly-review",
    description: "بررسی ساختاریافتهٔ آخرین گزارش‌های کدال یک نماد و مقایسه با تز سرمایه‌گذاری در ژورنال",
    disableModelInvocation: false,
    userInvocable: true,
    allowedTools: ["codal_search", "instrument_quote", "portfolio_overview", "list_journal_entries"],
    modelRole: "agent",
    argumentHint: "نام نماد (مثلاً فولاد)",
    contextMode: "inline",
    body: `# بررسی کدال و تطبیق با تز ژورنال

1. با \`codal_search\` آخرین اطلاعیه‌های کدال نماد درخواستی را بگیر.
2. با \`instrument_quote\` قیمت پایانی و آخرین معامله را چک کن.
3. با \`list_journal_entries\` ببین آیا تز یا شرط ابطالی برای این نماد ثبت شده است.
4. یک گزارش کوتاه شامل: مهم‌ترین اطلاعیه‌های اخیر، ریسک‌های احتمالی (مجمع، افزایش سرمایه، شفاف‌سازی) و وضعیت نسبت به شرط ابطال ژورنال ارائه بده.`,
  },
  {
    name: "portfolio-health-check",
    description: "چکاپ جامع هفتگی پورتفولیو: تمرکز نمادها، عملکرد مقابل شاخص و تتر، و انضباط ژورنال",
    disableModelInvocation: false,
    userInvocable: true,
    allowedTools: ["portfolio_overview", "list_journal_entries"],
    modelRole: "agent",
    argumentHint: "نام پورتفولیو (اختیاری)",
    contextMode: "fork",
    body: `# چکاپ هفتگی پورتفولیو

1. با \`portfolio_overview\` وضعیت کل سبد، وزن هر نماد، سود و زیان باز و مقایسه با شاخص کل و تتر را بخوان.
2. با \`list_journal_entries\` نرخ پایبندی به قواعد، میانگین R-Multiple، تعداد بردهای خطرناک و تصمیم‌های سررسید بازبینی را چک کن.
3. خروجی را در ۳ بخش کوتاه و عملی بده: (الف) نقاط قوت و ریسک تمرکز، (ب) وضعیت انضباطی و سوگیری‌ها، (ج) ۳ اقدام مشخص برای هفتهٔ آینده (بدون صدور دستور خرید/فروش).`,
  },
];
