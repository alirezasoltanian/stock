"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from "react";
import {
  BrainIcon,
  BriefcaseIcon,
  CalculatorIcon,
  FileSearchIcon,
  MessageSquarePlusIcon,
  NotebookPenIcon,
  PlugIcon,
  RadioIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
  TrendingUpIcon,
  WalletIcon,
  XIcon,
} from "lucide-react";

import {
  TokenInput,
  TokenInputEditor,
  TokenInputToken,
  TokenInputTokenRemove,
  type Token,
  type TokenInputValue,
} from "@/components/ui/token-input";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuGroup,
  TriggerMenuGroupLabel,
  TriggerMenuItem,
  TriggerMenuItemIcon,
  TriggerMenuList,
  TriggerMenuStatus,
  type TriggerDefinition,
  type TriggerMenuDataItem,
} from "@/components/ui/trigger-menu";
import {
  BUILTIN_SLASH_COMMANDS,
  type ComposerContextPayload,
} from "@/lib/chat/directives";

export type ComposerTokenKind =
  | "skill"
  | "command"
  | "connector"
  | "symbol"
  | "portfolio"
  | "account"
  | "channel"
  | "rules"
  | "memory";

type MenuMeta = {
  kind: ComposerTokenKind;
  group: string;
  description?: string;
  hint?: string;
};

type SearchInstrumentResult = {
  insCode: string;
  symbol: string;
  name: string;
};

function KindIcon({ kind, className }: { kind: ComposerTokenKind; className?: string }) {
  switch (kind) {
    case "skill":
      return <SparklesIcon aria-hidden="true" className={className} />;
    case "command":
      return <TerminalIcon aria-hidden="true" className={className} />;
    case "connector":
      return <PlugIcon aria-hidden="true" className={className} />;
    case "symbol":
      return <TrendingUpIcon aria-hidden="true" className={className} />;
    case "portfolio":
      return <BriefcaseIcon aria-hidden="true" className={className} />;
    case "account":
      return <WalletIcon aria-hidden="true" className={className} />;
    case "channel":
      return <RadioIcon aria-hidden="true" className={className} />;
    case "rules":
      return <ShieldCheckIcon aria-hidden="true" className={className} />;
    case "memory":
      return <BrainIcon aria-hidden="true" className={className} />;
  }
}

function CommandIcon({ id }: { id: string }) {
  switch (id) {
    case "portfolio":
      return <BriefcaseIcon aria-hidden="true" />;
    case "rules":
      return <ShieldCheckIcon aria-hidden="true" />;
    case "journal":
      return <NotebookPenIcon aria-hidden="true" />;
    case "codal":
      return <FileSearchIcon aria-hidden="true" />;
    case "fee":
      return <CalculatorIcon aria-hidden="true" />;
    case "memory":
      return <BrainIcon aria-hidden="true" />;
    case "new":
      return <MessageSquarePlusIcon aria-hidden="true" />;
    default:
      return <TerminalIcon aria-hidden="true" />;
  }
}

function tokenKindOf(token: Token): ComposerTokenKind {
  const candidate = (typeof token.data?.kind === "string" ? token.data.kind : token.type) as ComposerTokenKind;
  return candidate || "command";
}

function isSlashKind(kind: ComposerTokenKind) {
  return kind === "skill" || kind === "command";
}

function tokenPrefix(kind: ComposerTokenKind) {
  return isSlashKind(kind) ? "/" : "@";
}

function matchesQuery(item: TriggerMenuDataItem<string>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (item.label.toLowerCase().includes(q)) return true;
  if (item.value.toLowerCase().includes(q)) return true;
  return Boolean(item.keywords?.some((kw) => kw.toLowerCase().includes(q)));
}

export type ChatComposerController = ReturnType<typeof import("@/components/ui/token-input").createTokenInputController>;

export function ChatComposerInput({
  controller,
  anchorRef,
  disabled,
  placeholder,
  onValueChange,
  onSubmit,
  onPasteFiles,
}: {
  controller: ChatComposerController;
  anchorRef: React.RefObject<HTMLElement | null>;
  disabled?: boolean;
  placeholder: string;
  onValueChange: (value: TokenInputValue) => void;
  onSubmit: (value: TokenInputValue) => void;
  onPasteFiles?: (files: File[]) => void;
}) {
  const [context, setContext] = useState<ComposerContextPayload | null>(null);
  const [activeTrigger, setActiveTrigger] = useState<string | null>(null);
  const [activeQuery, setActiveQuery] = useState("");
  const symbolMetaRef = useRef(new Map<string, MenuMeta>());
  const anchor = useMemo(
    () => ({
      getBoundingClientRect: () => anchorRef.current?.getBoundingClientRect() ?? new DOMRect(),
    }),
    [anchorRef],
  );

  useEffect(() => {
    let active = true;
    fetch("/api/chat/context")
      .then((res) => (res.ok ? (res.json() as Promise<ComposerContextPayload>) : null))
      .then((data) => {
        if (active && data) setContext(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const { slashItems, slashMeta } = useMemo(() => {
    const items: TriggerMenuDataItem<string>[] = [];
    const meta = new Map<string, MenuMeta>();

    for (const skill of context?.skills ?? []) {
      const value = `skill:${skill.name}`;
      items.push({
        value,
        label: skill.name,
        keywords: [skill.description, skill.argumentHint ?? "", "اسکیل", "skill"].filter(Boolean),
      });
      meta.set(value, {
        kind: "skill",
        group: "اسکیل‌ها",
        description: skill.description,
        hint: skill.argumentHint ?? undefined,
      });
    }

    for (const cmd of BUILTIN_SLASH_COMMANDS) {
      const value = `cmd:${cmd.id}`;
      items.push({
        value,
        label: cmd.label,
        keywords: [cmd.id, ...cmd.keywords],
        after: cmd.localAction ? "submit" : "compose",
      });
      meta.set(value, {
        kind: "command",
        group: "دستورهای سریع",
        description: cmd.description,
        hint: `/${cmd.id}`,
      });
    }

    return { slashItems: items, slashMeta: meta };
  }, [context]);

  const { staticMentionItems, mentionMeta } = useMemo(() => {
    const items: TriggerMenuDataItem<string>[] = [];
    const meta = new Map<string, MenuMeta>();

    for (const conn of context?.connectors ?? []) {
      const value = `mcp:${conn.slug}`;
      items.push({
        value,
        label: conn.name,
        keywords: ["mcp", "کانکتور", "پلاگین", conn.slug],
      });
      meta.set(value, {
        kind: "connector",
        group: "کانکتورهای MCP",
        description: conn.toolCount > 0 ? `${conn.toolCount} ابزار آماده` : "سرور MCP متصل",
      });
    }

    for (const portfolio of context?.portfolios ?? []) {
      const value = `portfolio:${portfolio.id}`;
      items.push({
        value,
        label: portfolio.name,
        keywords: ["پورتفولیو", "پرتفو", "portfolio"],
      });
      meta.set(value, {
        kind: "portfolio",
        group: "پورتفولیوها و حساب‌ها",
        description: "پورتفولیو",
      });
    }

    for (const account of context?.accounts ?? []) {
      const value = `account:${account.id}`;
      items.push({
        value,
        label: account.name,
        keywords: ["حساب", "کارگزاری", account.brokerName ?? "", "account"].filter(Boolean),
      });
      meta.set(value, {
        kind: "account",
        group: "پورتفولیوها و حساب‌ها",
        description: account.brokerName ? `حساب کارگزاری ${account.brokerName}` : "حساب کارگزاری",
      });
    }

    for (const ch of context?.channels ?? []) {
      const value = `channel:${ch.id}`;
      items.push({
        value,
        label: ch.title,
        keywords: ["کانال", "channel", ch.handle].filter(Boolean),
      });
      meta.set(value, {
        kind: "channel",
        group: "کانال‌های بورسی",
        description: ch.handle ? `@${ch.handle}` : "کانال بله",
      });
    }

    items.push(
      {
        value: "rules:personal",
        label: "قواعد شخصی",
        keywords: ["rules", "قواعد", "ریسک", "چک‌لیست"],
      },
      {
        value: "memory:active",
        label: "حافظه دستیار",
        keywords: ["memory", "حافظه", "یادداشت"],
      },
    );
    meta.set("rules:personal", {
      kind: "rules",
      group: "زمینهٔ دستیار",
      description: "سقف وزن، تمرکز صنعت و چک‌لیست رفتاری",
    });
    meta.set("memory:active", {
      kind: "memory",
      group: "زمینهٔ دستیار",
      description: "نکات ذخیره‌شده در حافظه بلندمدت",
    });

    return { staticMentionItems: items, mentionMeta: meta };
  }, [context]);

  const loadMentions = useCallback(
    async (query: string, { signal }: { signal: AbortSignal }): Promise<TriggerMenuDataItem<string>[]> => {
      const filteredStatic = staticMentionItems.filter((item) => matchesQuery(item, query));
      const trimmed = query.trim();
      if (trimmed.length < 2) return filteredStatic;

      try {
        const res = await fetch(`/api/instruments/search?q=${encodeURIComponent(trimmed)}`, { signal });
        if (!res.ok) return filteredStatic;
        const data = (await res.json()) as { results?: SearchInstrumentResult[] };
        const symbols = (data.results ?? []).slice(0, 8).map((inst): TriggerMenuDataItem<string> => {
          const value = `symbol:${inst.insCode}`;
          symbolMetaRef.current.set(value, {
            kind: "symbol",
            group: "نمادهای بورس",
            description: inst.name,
          });
          return {
            value,
            label: inst.symbol,
            keywords: [inst.name, inst.insCode],
          };
        });
        return [...symbols, ...filteredStatic];
      } catch (err) {
        if ((err as Error)?.name === "AbortError") throw err;
        return filteredStatic;
      }
    },
    [staticMentionItems],
  );

  const getMeta = useCallback(
    (value: string): MenuMeta | undefined =>
      slashMeta.get(value) ?? mentionMeta.get(value) ?? symbolMetaRef.current.get(value),
    [slashMeta, mentionMeta],
  );

  const triggers = useMemo<TriggerDefinition<string>[]>(
    () => [
      {
        char: "/",
        type: "slash",
        spaces: 1,
        maxLength: 40,
        items: slashItems,
        insert: (item) => {
          const meta = slashMeta.get(item.value);
          return {
            type: meta?.kind ?? "command",
            value: item.value,
            label: item.label,
            data: { kind: meta?.kind ?? "command", description: meta?.description },
          };
        },
      },
      {
        char: "@",
        type: "mention",
        spaces: 1,
        maxLength: 40,
        items: loadMentions,
        insert: (item) => {
          const meta = mentionMeta.get(item.value) ?? symbolMetaRef.current.get(item.value);
          return {
            type: meta?.kind ?? "symbol",
            value: item.value,
            label: item.label,
            data: { kind: meta?.kind ?? "symbol", description: meta?.description },
          };
        },
      },
    ],
    [slashItems, slashMeta, loadMentions, mentionMeta],
  );

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!onPasteFiles) return;
    const items = Array.from(event.clipboardData?.items ?? []);
    const pastedFiles = items
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (pastedFiles.length > 0) {
      event.preventDefault();
      onPasteFiles(pastedFiles);
    }
  };

  return (
    <TokenInput
      controller={controller}
      disabled={disabled}
      tokenDeletion="whole"
      onValueChange={(next) => onValueChange(next)}
      onSubmit={(next) => onSubmit(next)}
      renderToken={(token) => {
        const kind = tokenKindOf(token);
        const cmdId = token.value.startsWith("cmd:") ? token.value.slice(4) : null;
        return (
          <TokenInputToken
            className={
              isSlashKind(kind)
                ? "border-primary/25 bg-primary/10 text-primary"
                : "border-border bg-secondary text-secondary-foreground"
            }
          >
            {cmdId ? <CommandIcon id={cmdId} /> : <KindIcon kind={kind} />}
            <span>
              {tokenPrefix(kind)}
              {token.label}
            </span>
            <TokenInputTokenRemove aria-label={`حذف ${token.label}`}>
              <XIcon aria-hidden="true" className="size-3" />
            </TokenInputTokenRemove>
          </TokenInputToken>
        );
      }}
    >
      <TokenInputEditor
        aria-label="متن پیام"
        placeholder={placeholder}
        onPaste={handlePaste}
      />
      <TriggerMenu
        triggers={triggers}
        onOpenChange={(open, details) => {
          setActiveTrigger(open ? details.trigger : null);
          if (!open) setActiveQuery("");
        }}
        onQueryChange={(query, details) => {
          setActiveTrigger(details.trigger);
          setActiveQuery(query);
        }}
      >
        <TriggerMenuContent anchor={anchor} side="top" align="start" sideOffset={8}>
          <TriggerMenuStatus>
            {(state) =>
              state.loading
                ? "در حال جستجو…"
                : activeTrigger === "@" && activeQuery.trim().length < 2
                  ? "برای جستجوی زندهٔ نمادها حداقل ۲ حرف تایپ کنید"
                  : ""
            }
          </TriggerMenuStatus>
          <TriggerMenuEmpty>
            {(state) =>
              state.empty && !state.loading
                ? activeTrigger === "/"
                  ? "اسکیل یا دستوری با این نام پیدا نشد."
                  : "موردی پیدا نشد؛ برای جستجوی نماد حداقل ۲ حرف بنویسید."
                : null
            }
          </TriggerMenuEmpty>
          <TriggerMenuList>
            {(state) => {
              const items = state.items as TriggerMenuDataItem<string>[];
              const groups = new Map<string, TriggerMenuDataItem<string>[]>();
              for (const item of items) {
                const groupName = getMeta(item.value)?.group ?? (state.trigger === "/" ? "دستورها" : "منابع");
                const list = groups.get(groupName);
                if (list) list.push(item);
                else groups.set(groupName, [item]);
              }
              return Array.from(groups.entries()).map(([groupLabel, groupItems]) => (
                <TriggerMenuGroup key={groupLabel}>
                  <TriggerMenuGroupLabel>{groupLabel}</TriggerMenuGroupLabel>
                  {groupItems.map((item) => {
                    const meta = getMeta(item.value);
                    const kind = meta?.kind ?? (state.trigger === "/" ? "command" : "symbol");
                    const cmdId = item.value.startsWith("cmd:") ? item.value.slice(4) : null;
                    return (
                      <TriggerMenuItem
                        key={item.value}
                        value={item.value}
                        label={item.label}
                        disabled={item.disabled}
                      >
                        <TriggerMenuItemIcon>
                          {cmdId ? <CommandIcon id={cmdId} /> : <KindIcon kind={kind} />}
                        </TriggerMenuItemIcon>
                        <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                          <span className="truncate font-medium">
                            {state.trigger === "/" ? `/${item.label}` : item.label}
                          </span>
                          {meta?.description && (
                            <span className="truncate text-xs text-muted-foreground">
                              {meta.description}
                            </span>
                          )}
                        </div>
                      </TriggerMenuItem>
                    );
                  })}
                </TriggerMenuGroup>
              ));
            }}
          </TriggerMenuList>
        </TriggerMenuContent>
      </TriggerMenu>
    </TokenInput>
  );
}
