import { asSchema, tool, type Tool } from "ai";
import { z } from "zod";

import { instructions } from "@/lib/agent/agent";
import { buildTools } from "@/lib/agent/tools";
import { optionalContext } from "@/lib/chat/optional-context";
import { loadWorkspaceMcpTools } from "@/lib/connectors/service";
import type { MarketSources } from "@/lib/market/sources";
import { loadActiveMemoryPrompt } from "@/lib/memory/service";
import type { WorkspaceCtx } from "@/lib/portfolio/service";
import { buildSkillIndexPrompt, getSkillByName, listSkills } from "@/lib/skills/service";

import type { McpAccessScope } from "./tokens";

export const MCP_SERVER_INFO = {
  name: "stock-assistant",
  title: "دستیار بورس (Stock Assistant)",
  version: "1.0.0",
};

const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

export const MCP_READ_TOOL_NAMES = new Set([
  "portfolio_overview",
  "list_accounts",
  "list_proposals",
  "list_capital_sources",
  "capital_source_report",
  "list_ledger_entries",
  "check_trade_rules",
  "list_journal_entries",
  "list_memories",
  "instrument_quote",
  "instrument_history",
  "index_history",
  "fee_estimate",
  "codal_search",
  "channel_feed",
  "read_channel_post",
  "channel_scorecard",
  "load_skill",
]);

export const MCP_PROPOSE_TOOL_NAMES = new Set([
  "propose_trades",
  "propose_cash_moves",
  "propose_transfer",
  "create_journal_entry",
  "save_memory",
  "suggest_memory",
  "confirm_memory",
  "forget_memory",
]);

const DESTRUCTIVE_TOOL_NAMES = new Set(["forget_memory"]);

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

type JsonRpcSuccess = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
};

type JsonRpcError = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
};

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

export type McpServerDeps = {
  ctx: WorkspaceCtx;
  sources: MarketSources;
  scope: McpAccessScope;
  includeConnectors: boolean;
  abortSignal?: AbortSignal;
  loadConnectors?: typeof loadWorkspaceMcpTools;
};

function rpcOk(id: JsonRpcId, result: unknown): JsonRpcSuccess {
  return { jsonrpc: "2.0", id, result };
}

function rpcErr(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcError {
  return { jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } };
}

function negotiateProtocolVersion(requested: unknown): string {
  if (typeof requested === "string" && /^202[4-9]-\d{2}-\d{2}$/.test(requested)) {
    return requested;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

function safeJsonStringify(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, val) => (typeof val === "bigint" ? val.toString() : val),
    2,
  );
}

function normalizeJsonSchema(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") {
    return { type: "object", properties: {} };
  }
  const copy = { ...(raw as Record<string, unknown>) };
  delete copy.$schema;
  if (!copy.type) copy.type = "object";
  if (copy.type === "object" && !copy.properties) copy.properties = {};
  return copy;
}

/**
 * Builds the scoped MCP tool map.
 * Unlike in-app chat, `load_skill` returns skill instructions directly so the calling frontier model
 * (e.g. ChatGPT Plus) executes the skill itself rather than delegating to an internal gateway model.
 */
function buildScopedTools(
  ctx: WorkspaceCtx,
  sources: MarketSources,
  scope: McpAccessScope,
  extraTools: Record<string, Tool>,
): Record<string, Tool> {
  const allBuiltin = buildTools(ctx, sources, extraTools) as Record<string, Tool>;
  const scoped: Record<string, Tool> = {};

  for (const [name, definition] of Object.entries(allBuiltin)) {
    if (name === "load_skill") continue;
    const allowed =
      MCP_READ_TOOL_NAMES.has(name) || (scope === "propose" && MCP_PROPOSE_TOOL_NAMES.has(name));
    if (allowed) scoped[name] = definition;
  }

  scoped.load_skill = tool({
    description:
      "Loads an enabled workspace skill (SKILL.md) by name and returns its full instructions and allowed tools so you can follow it directly.",
    inputSchema: z.object({
      name: z.string().describe("Skill slug from the active skills index"),
    }),
    execute: async ({ name }) => {
      const skill = await getSkillByName(ctx, name);
      if (!skill || !skill.enabled) return { error: `اسکیل فعالی به نام «${name}» پیدا نشد.` };
      return {
        name: skill.name,
        version: skill.version,
        description: skill.description,
        allowedTools: skill.allowedTools,
        instructions: skill.body,
      };
    },
  });

  for (const [name, definition] of Object.entries(extraTools)) {
    if (!(name in scoped)) scoped[name] = definition;
  }

  return scoped;
}

function toolAnnotations(name: string) {
  const readOnly = MCP_READ_TOOL_NAMES.has(name);
  const destructive = DESTRUCTIVE_TOOL_NAMES.has(name);
  return {
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: readOnly,
    openWorldHint: !MCP_READ_TOOL_NAMES.has(name) && !MCP_PROPOSE_TOOL_NAMES.has(name),
  };
}

function buildInitInstructions(scope: McpAccessScope): string {
  const scopeHint =
    scope === "read"
      ? "دسترسی این توکن فقط‌خواندنی است."
      : "هیچ نوشتن مستقیمی در دفتر کل انجام نمی‌شود؛ ابزارهای propose_* فقط پیشنهاد برای تأیید کاربر در سایت می‌سازند.";
  return [
    "این سرور MCP فقط برای کارهای مرتبط با بورس ایران، پرتفوی، دفتر کل، قواعد شخصی و کدال کاربر است؛ در گفتگوهای غیرمرتبط ابزارهای آن را نادیده بگیر و فراخوانی نکن.",
    `مبالغ ابزارها به ریال است (مبالغ کل را به تومان و قیمت هر سهم را به ریال بگو). ${scopeHint} برای قواعد کامل، حافظه و اسکیل‌ها در بحث‌های بورسی از پرامپت stock_advisor_rules یا ابزارهای list_memories و load_skill استفاده کن.`,
  ].join("\n");
}

async function buildFullAdvisorRules(ctx: WorkspaceCtx, scope: McpAccessScope): Promise<string> {
  const [memoryPrompt, skillPrompt] = await Promise.all([
    optionalContext(loadActiveMemoryPrompt(ctx), ""),
    optionalContext(buildSkillIndexPrompt(ctx), ""),
  ]);
  const scopeNote =
    scope === "read"
      ? "توکن فعلی فقط‌خواندنی (read-only) است؛ ابزارهای ساخت پیشنهاد و تغییر حافظه در دسترس نیستند."
      : "توکن فعلی مجاز به خواندن داده‌ها و ساخت پیشنهادها/ژورنال/حافظه است؛ هیچ نوشتن مستقیم در دفتر کل وجود ندارد و هر پیشنهاد باید توسط کاربر در سایت تأیید شود.";
  return [instructions(), scopeNote, memoryPrompt, skillPrompt].filter(Boolean).join("\n\n");
}

async function loadConnectorToolsWithTimeout(
  deps: McpServerDeps,
): Promise<{ tools: Record<string, Tool>; close: () => Promise<void> }> {
  if (!deps.includeConnectors) return { tools: {}, close: async () => {} };
  const loader = deps.loadConnectors ?? loadWorkspaceMcpTools;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      optionalContext(loader(deps.ctx), { tools: {}, close: async () => {} }),
      new Promise<{ tools: Record<string, Tool>; close: () => Promise<void> }>((resolve) => {
        timer = setTimeout(() => resolve({ tools: {}, close: async () => {} }), 10_000);
      }),
    ]);
    return result;
  } finally {
    clearTimeout(timer);
  }
}

async function handleSingleMessage(raw: unknown, deps: McpServerDeps): Promise<JsonRpcResponse | null> {
  if (!raw || typeof raw !== "object") {
    return rpcErr(null, -32600, "Invalid Request");
  }
  const msg = raw as Partial<JsonRpcRequest>;
  const id: JsonRpcId = typeof msg.id === "string" || typeof msg.id === "number" ? msg.id : null;
  const isNotification = msg.id === undefined;

  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcErr(id, -32600, "Invalid JSON-RPC 2.0 request");
  }

  if (isNotification || msg.method.startsWith("notifications/")) {
    return null;
  }

  const params = msg.params && typeof msg.params === "object" ? msg.params : {};

  switch (msg.method) {
    case "initialize": {
      const protocolVersion = negotiateProtocolVersion(params.protocolVersion);
      return rpcOk(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          prompts: { listChanged: false },
          resources: { listChanged: false },
        },
        serverInfo: MCP_SERVER_INFO,
        instructions: buildInitInstructions(deps.scope),
      });
    }

    case "ping":
      return rpcOk(id, {});

    case "tools/list": {
      const connectors = await loadConnectorToolsWithTimeout(deps);
      try {
        const scoped = buildScopedTools(deps.ctx, deps.sources, deps.scope, connectors.tools);
        const tools = await Promise.all(
          Object.entries(scoped).map(async ([name, definition]) => {
            const schema = asSchema(definition.inputSchema);
            const rawJsonSchema = await schema.jsonSchema;
            return {
              name,
              description: definition.description ?? name,
              inputSchema: normalizeJsonSchema(rawJsonSchema),
              annotations: toolAnnotations(name),
            };
          }),
        );
        return rpcOk(id, { tools });
      } finally {
        await connectors.close().catch(() => {});
      }
    }

    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      if (!name) return rpcErr(id, -32602, "Tool name is required");
      const rawArgs = params.arguments && typeof params.arguments === "object" ? params.arguments : {};

      const needConnectors =
        deps.includeConnectors && !MCP_READ_TOOL_NAMES.has(name) && !MCP_PROPOSE_TOOL_NAMES.has(name);
      const connectors = needConnectors
        ? await loadConnectorToolsWithTimeout(deps)
        : { tools: {}, close: async () => {} };

      try {
        const scoped = buildScopedTools(deps.ctx, deps.sources, deps.scope, connectors.tools);
        const selected = scoped[name];
        if (!selected || !selected.execute) {
          return rpcErr(id, -32602, `Tool "${name}" is not available for this access token.`);
        }

        const schema = asSchema(selected.inputSchema);
        let validatedArgs: unknown = rawArgs;
        if (schema.validate) {
          const check = await schema.validate(rawArgs);
          if (!check.success) {
            return rpcOk(id, {
              isError: true,
              content: [{ type: "text", text: `ورودی ابزار «${name}» نامعتبر است: ${check.error.message}` }],
            });
          }
          validatedArgs = check.value;
        }

        try {
          const output = await selected.execute(validatedArgs as never, {
            toolCallId: `mcp_${crypto.randomUUID()}`,
            messages: [],
            abortSignal: deps.abortSignal,
            context: {},
          });
          const text = typeof output === "string" ? output : safeJsonStringify(output);
          return rpcOk(id, {
            content: [{ type: "text", text }],
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "خطای ناشناخته در اجرای ابزار.";
          return rpcOk(id, {
            isError: true,
            content: [{ type: "text", text: message }],
          });
        }
      } finally {
        await connectors.close().catch(() => {});
      }
    }

    case "prompts/list": {
      const skills = await optionalContext(listSkills(deps.ctx), []);
      const enabledSkills = skills.filter((s) => s.enabled);
      return rpcOk(id, {
        prompts: [
          {
            name: "stock_advisor_rules",
            description: "قواعد کامل دستیار بورس، حافظهٔ فعال و فهرست اسکیل‌های فضای کاری",
          },
          ...enabledSkills.map((skill) => ({
            name: `skill_${skill.name}`,
            description: skill.description,
            arguments: skill.argumentHint
              ? [{ name: "target", description: skill.argumentHint, required: false }]
              : [],
          })),
        ],
      });
    }

    case "prompts/get": {
      const name = typeof params.name === "string" ? params.name : "";
      if (name === "stock_advisor_rules") {
        const text = await buildFullAdvisorRules(deps.ctx, deps.scope);
        return rpcOk(id, {
          description: "قواعد و حافظهٔ فعال دستیار بورس",
          messages: [{ role: "user", content: { type: "text", text } }],
        });
      }
      if (name.startsWith("skill_")) {
        const slug = name.slice("skill_".length);
        const skill = await getSkillByName(deps.ctx, slug);
        if (!skill || !skill.enabled) {
          return rpcErr(id, -32602, `Skill prompt "${name}" not found`);
        }
        const args = params.arguments && typeof params.arguments === "object"
          ? (params.arguments as Record<string, unknown>)
          : {};
        const target = typeof args.target === "string" && args.target.trim() ? `\n\nهدف/زمینه: ${args.target.trim()}` : "";
        return rpcOk(id, {
          description: skill.description,
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `اسکیل «${skill.name}» (نسخه ${skill.version}):\n\n${skill.body}${target}`,
              },
            },
          ],
        });
      }
      return rpcErr(id, -32602, `Prompt "${name}" not found`);
    }

    case "resources/list":
      return rpcOk(id, {
        resources: [
          {
            uri: "stock://advisor/instructions",
            name: "advisor-instructions",
            description: "قواعد و راهنمای دستیار بورس (ریال/تومان، استناد کانال، پیشنهادها)",
            mimeType: "text/markdown",
          },
          {
            uri: "stock://advisor/memory",
            name: "advisor-memory",
            description: "حافظهٔ بلندمدت فعالِ فضای کاری",
            mimeType: "text/markdown",
          },
          {
            uri: "stock://advisor/skills",
            name: "advisor-skills",
            description: "فهرست اسکیل‌های فعال (SKILL.md)",
            mimeType: "text/markdown",
          },
        ],
      });

    case "resources/read": {
      const uri = typeof params.uri === "string" ? params.uri : "";
      if (uri === "stock://advisor/instructions") {
        return rpcOk(id, {
          contents: [{ uri, mimeType: "text/markdown", text: instructions() }],
        });
      }
      if (uri === "stock://advisor/memory") {
        const text = (await optionalContext(loadActiveMemoryPrompt(deps.ctx), "")) || "حافظهٔ فعالی ثبت نشده است.";
        return rpcOk(id, {
          contents: [{ uri, mimeType: "text/markdown", text }],
        });
      }
      if (uri === "stock://advisor/skills") {
        const text = (await optionalContext(buildSkillIndexPrompt(deps.ctx), "")) || "اسکیل فعالی ثبت نشده است.";
        return rpcOk(id, {
          contents: [{ uri, mimeType: "text/markdown", text }],
        });
      }
      return rpcErr(id, -32602, `Unknown resource URI: ${uri}`);
    }

    default:
      return rpcErr(id, -32601, `Method not found: ${msg.method}`);
  }
}

/**
 * Processes a JSON-RPC 2.0 single request or batch payload for stateless Streamable HTTP MCP.
 * Returns `null` when all incoming messages are notifications (caller should respond `202 Accepted`).
 */
export async function handleMcpJsonRpcPayload(
  payload: unknown,
  deps: McpServerDeps,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0) return rpcErr(null, -32600, "Invalid Request");
    const responses = (await Promise.all(payload.map((entry) => handleSingleMessage(entry, deps)))).filter(
      (res): res is JsonRpcResponse => res !== null,
    );
    return responses.length > 0 ? responses : null;
  }
  return handleSingleMessage(payload, deps);
}
