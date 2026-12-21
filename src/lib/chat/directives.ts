import { z } from "zod";

export type ComposerContextPayload = {
  skills: { name: string; description: string; argumentHint: string | null }[];
  connectors: { slug: string; name: string; toolCount: number }[];
  portfolios: { id: string; name: string }[];
  accounts: { id: string; name: string; brokerName: string | null }[];
  channels: { id: string; title: string; handle: string }[];
};

export type BuiltinSlashCommand = {
  id: "portfolio" | "rules" | "journal" | "codal" | "fee" | "memory" | "new";
  label: string;
  description: string;
  keywords: string[];
  promptInstruction?: string;
  localAction?: "new-conversation";
};

export const BUILTIN_SLASH_COMMANDS: BuiltinSlashCommand[] = [
  {
    id: "portfolio",
    label: "گزارش پرتفوی",
    description: "ارزش فعلی، سود و زیان و ترکیب دارایی‌ها",
    keywords: ["portfolio", "پورتفولیو", "پرتفو", "دارایی", "بازده"],
    promptInstruction: "گزارش خلاصه و دقیق از ارزش فعلی، سود/زیان و ترکیب دارایی‌های پرتفوی کاربر با ابزار portfolio_overview بده.",
  },
  {
    id: "rules",
    label: "بررسی قواعد معاملاتی",
    description: "چک کردن سقف وزن، تمرکز صنعت و ریسک شخصی",
    keywords: ["rules", "قواعد", "ریسک", "سقف", "چک‌لیست"],
    promptInstruction: "قواعد معاملاتی شخصی کاربر را با ابزار check_trade_rules بررسی کن و وضعیت رعایت یا نقض آن‌ها را شفاف گزارش بده.",
  },
  {
    id: "journal",
    label: "ثبت در ژورنال تصمیم",
    description: "ثبت تصمیم جدید با تز، شرط ابطال و پیش‌مرگ",
    keywords: ["journal", "ژورنال", "تصمیم", "ثبت", "تز"],
    promptInstruction: "به کاربر کمک کن یک تصمیم معاملاتی در ژورنال (create_journal_entry) با تز قابل ابطال، شرط ابطال و پیش‌مرگ ثبت کند.",
  },
  {
    id: "codal",
    label: "جستجوی کدال",
    description: "اطلاعیه‌ها، صورت‌های مالی و گزارش‌های ماهانه",
    keywords: ["codal", "کدال", "اطلاعیه", "گزارش", "مجمع"],
    promptInstruction: "با ابزار codal_search اطلاعیه‌ها و گزارش‌های مرتبط در کدال را جستجو و خلاصه کن.",
  },
  {
    id: "fee",
    label: "محاسبه کارمزد",
    description: "برآورد کارمزد خرید و فروش و نقطه سر‌به‌سر",
    keywords: ["fee", "کارمزد", "سر‌به‌سر", "سربسر"],
    promptInstruction: "با ابزار fee_estimate کارمزد دقیق معامله و نقطه سر‌به‌سر را محاسبه کن.",
  },
  {
    id: "memory",
    label: "مرور حافظه دستیار",
    description: "نمایش نکات ذخیره‌شده در حافظه بلندمدت",
    keywords: ["memory", "حافظه", "یادت", "یادداشت"],
    promptInstruction: "فهرست حافظه‌های فعال دستیار را با ابزار list_memories بخوان و خلاصه نمایش بده.",
  },
  {
    id: "new",
    label: "گفتگوی تازه",
    description: "شروع یک گفتگوی جدید با کانتکست خالی",
    keywords: ["new", "جدید", "تازه", "چت"],
    localAction: "new-conversation",
  },
];

export const chatDirectivesSchema = z.object({
  skills: z.array(z.string().min(1).max(120)).max(8).optional(),
  commands: z.array(z.string().min(1).max(64)).max(6).optional(),
  connectors: z.array(z.object({ slug: z.string().min(1).max(120), name: z.string().min(1).max(160) })).max(8).optional(),
  symbols: z.array(z.object({ insCode: z.string().min(1).max(64), symbol: z.string().min(1).max(80), name: z.string().max(160).optional() })).max(12).optional(),
  portfolios: z.array(z.object({ id: z.string().min(1).max(80), name: z.string().min(1).max(160) })).max(8).optional(),
  accounts: z.array(z.object({ id: z.string().min(1).max(80), name: z.string().min(1).max(160) })).max(8).optional(),
  channels: z.array(z.object({ id: z.string().min(1).max(80), title: z.string().min(1).max(160) })).max(8).optional(),
  includeRules: z.boolean().optional(),
  includeMemory: z.boolean().optional(),
});

export type ChatDirectives = z.infer<typeof chatDirectivesSchema>;

export type TokenSegment =
  | string
  | {
      type: string;
      value: string;
      label: string;
      data?: Record<string, unknown>;
    };

export function extractDirectivesFromValue(segments: readonly TokenSegment[]): {
  text: string;
  directives: ChatDirectives | undefined;
  localAction?: "new-conversation";
} {
  const skills = new Set<string>();
  const commands = new Set<string>();
  const connectors = new Map<string, { slug: string; name: string }>();
  const symbols = new Map<string, { insCode: string; symbol: string; name?: string }>();
  const portfolios = new Map<string, { id: string; name: string }>();
  const accounts = new Map<string, { id: string; name: string }>();
  const channels = new Map<string, { id: string; name: string }>();
  let includeRules = false;
  let includeMemory = false;
  let localAction: "new-conversation" | undefined;

  const textParts: string[] = [];

  for (const seg of segments) {
    if (typeof seg === "string") {
      textParts.push(seg);
      continue;
    }

    const kind = typeof seg.data?.kind === "string" ? seg.data.kind : seg.type;

    if (kind === "skill") {
      const name = seg.value.replace(/^skill:/, "");
      skills.add(name);
      textParts.push(`/${seg.label}`);
    } else if (kind === "command") {
      const cmdId = seg.value.replace(/^cmd:/, "");
      const preset = BUILTIN_SLASH_COMMANDS.find((c) => c.id === cmdId);
      if (preset?.localAction) {
        localAction = preset.localAction;
      } else {
        commands.add(cmdId);
      }
      textParts.push(`/${seg.label}`);
    } else if (kind === "connector") {
      const slug = seg.value.replace(/^mcp:/, "");
      connectors.set(slug, { slug, name: seg.label });
      textParts.push(`@${seg.label}`);
    } else if (kind === "symbol") {
      const insCode = seg.value.replace(/^symbol:/, "");
      const fullName = typeof seg.data?.description === "string" ? seg.data.description : undefined;
      symbols.set(insCode, { insCode, symbol: seg.label, ...(fullName ? { name: fullName } : {}) });
      textParts.push(`@${seg.label}`);
    } else if (kind === "portfolio") {
      const id = seg.value.replace(/^portfolio:/, "");
      portfolios.set(id, { id, name: seg.label });
      textParts.push(`@${seg.label}`);
    } else if (kind === "account") {
      const id = seg.value.replace(/^account:/, "");
      accounts.set(id, { id, name: seg.label });
      textParts.push(`@${seg.label}`);
    } else if (kind === "channel") {
      const id = seg.value.replace(/^channel:/, "");
      channels.set(id, { id, name: seg.label });
      textParts.push(`@${seg.label}`);
    } else if (kind === "rules") {
      includeRules = true;
      textParts.push(`@${seg.label}`);
    } else if (kind === "memory") {
      includeMemory = true;
      textParts.push(`@${seg.label}`);
    } else {
      textParts.push(seg.label);
    }
  }

  const directives: ChatDirectives = {};
  if (skills.size > 0) directives.skills = [...skills];
  if (commands.size > 0) directives.commands = [...commands];
  if (connectors.size > 0) directives.connectors = [...connectors.values()];
  if (symbols.size > 0) directives.symbols = [...symbols.values()];
  if (portfolios.size > 0) directives.portfolios = [...portfolios.values()];
  if (accounts.size > 0) directives.accounts = [...accounts.values()];
  if (channels.size > 0) directives.channels = [...channels.values()].map((c) => ({ id: c.id, title: c.name }));
  if (includeRules) directives.includeRules = true;
  if (includeMemory) directives.includeMemory = true;

  const hasDirectives = Object.keys(directives).length > 0;
  return {
    text: textParts.join("").replace(/[ \t]+/g, " ").trim(),
    directives: hasDirectives ? directives : undefined,
    localAction,
  };
}
