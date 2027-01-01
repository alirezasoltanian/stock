import { createAgentUIStream, createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";

import { createAssistant, type AssistantMessage } from "@/lib/agent/agent";
import { appActionName, appActionResult } from "@/lib/agent/app-actions";
import { askUserName, askUserResult } from "@/lib/agent/ask-user";
import { navigationCommand } from "@/lib/agent/navigation-command";
import { resolveActiveAiConfig } from "@/lib/ai/providers";
import { roleCan } from "@/lib/auth/permissions";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { fileKeyOf, forModel, isInlineModelType, storeAttachments } from "@/lib/chat/attachments";
import {
  createConversation,
  findConversationAccess,
  loadMessages,
  provisionalTitleFrom,
  saveMessages,
  updateConversationTitle,
} from "@/lib/chat/conversations";
import { chatDirectivesSchema } from "@/lib/chat/directives";
import { buildDirectivesPrompt } from "@/lib/chat/directives-prompt";
import { optionalContext } from "@/lib/chat/optional-context";
import { generateConversationTitle } from "@/lib/chat/title";
import { loadWorkspaceMcpTools } from "@/lib/connectors/service";
import { liveSources } from "@/lib/market/sources";
import { loadActiveMemoryPrompt } from "@/lib/memory/service";
import { buildSkillIndexPrompt } from "@/lib/skills/service";
import { fileStorage } from "@/lib/storage";

export const maxDuration = 300;

const body = z.object({
  id: z.uuid(),
  replay: z.enum(["edit", "retry"]).optional(),
  currentPage: z.string().regex(/^\/[a-zA-Z0-9/_-]*$/).max(200).optional(),
  directives: chatDirectivesSchema.optional(),
  message: z.object({
    id: z.string().min(1),
    role: z.enum(["user", "assistant"]),
    parts: z.array(z.record(z.string(), z.unknown())).min(1),
  }),
});

function getNavigation(message: UIMessage | undefined) {
  const part = message?.parts[0];
  if (message?.role === "user" && message.parts.length === 1 && part?.type === "text" && typeof part.text === "string") {
    return navigationCommand(part.text);
  }
}

function isGatewayAccessError(error: unknown): boolean {
  if (typeof error !== "object" || !error) return false;
  if ("code" in error && error.code === "EACCES") return true;
  return ("cause" in error && isGatewayAccessError(error.cause)) ||
    ("lastError" in error && isGatewayAccessError(error.lastError));
}

function completeClientTools(saved: UIMessage, incoming: z.infer<typeof body>["message"]) {
  if (saved.role !== "assistant" || saved.id !== incoming.id) return;
  const appOutputs = new Map(
    incoming.parts.flatMap((part) => {
      if (part.type !== `tool-${appActionName}` || part.state !== "output-available") return [];
      const output = appActionResult.safeParse(part.output);
      return output.success ? [[part.toolCallId, output.data] as const] : [];
    }),
  );
  const askOutputs = new Map(
    incoming.parts.flatMap((part) => {
      if (part.type !== `tool-${askUserName}` || part.state !== "output-available") return [];
      const output = askUserResult.safeParse(part.output);
      return output.success ? [[part.toolCallId, output.data] as const] : [];
    }),
  );
  let completedApp = false;
  let completedAsk = false;
  const parts = saved.parts.map((part): UIMessage["parts"][number] => {
    if (part.type === `tool-${appActionName}` && part.state === "input-available") {
      const output = appOutputs.get(part.toolCallId);
      if (!output) return part;
      completedApp = true;
      return { ...part, state: "output-available", output };
    }
    if (part.type === `tool-${askUserName}` && part.state === "input-available") {
      const output = askOutputs.get(part.toolCallId);
      if (!output) return part;
      completedAsk = true;
      return { ...part, state: "output-available", output };
    }
    return part;
  });
  if (completedApp || completedAsk) {
    // Keep tools enabled after ask_user so the agent can execute tools for the user's chosen options.
    return { message: { ...saved, parts }, disableTools: completedApp && !completedAsk };
  }
}

function dismissPendingAskUser(messages: UIMessage[]) {
  const updated: UIMessage[] = [];
  const next = messages.map((msg) => {
    if (msg.role !== "assistant") return msg;
    let changed = false;
    const parts = msg.parts.map((part): UIMessage["parts"][number] => {
      if (part.type === `tool-${askUserName}` && part.state === "input-available") {
        changed = true;
        return {
          ...part,
          state: "output-available",
          output: {
            dismissed: true,
            answers: {},
            summary: [{ id: "override", question: "پاسخ کاربر", answer: "کاربر به‌جای انتخاب از دکمه‌ها پیام جدیدی ارسال کرد" }],
          },
        };
      }
      return part;
    });
    if (!changed) return msg;
    const resolved = { ...msg, parts };
    updated.push(resolved);
    return resolved;
  });
  return { messages: next, updated };
}

export async function POST(request: Request) {
  const { ctx, user, workspace } = await workspaceCtx({ portfolio: ["read"] });
  const canWrite = roleCan(workspace.role, { portfolio: ["write"] });
  const member = { ...ctx, userId: user.id };
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "درخواست نامعتبر است." }, { status: 400 });

  const { id, message, currentPage, replay, directives } = parsed.data;
  const continued = message.role === "assistant";
  const access = await findConversationAccess(member, id);
  if (access === "forbidden") return NextResponse.json({ error: "گفتگو پیدا نشد." }, { status: 404 });
  const existedChat = access === "owned";
  if (!existedChat && (continued || replay)) return NextResponse.json({ error: "گفتگو پیدا نشد." }, { status: 404 });

  const history = existedChat ? await loadMessages(member, id).catch(() => null) : [];
  if (!history) return NextResponse.json({ error: "گفتگو پیدا نشد." }, { status: 404 });

  let stored: { message: UIMessage; inline: Map<string, string> };
  let disableTools = false;
  const lastUser = history.findLastIndex((entry) => entry.role === "user");
  const existing = history.findIndex((entry) => entry.id === message.id);
  const replaying = replay && !continued && existing !== -1;
  if ((replay && continued) || (replaying && existing !== lastUser)) {
    return NextResponse.json({ error: "فقط آخرین پیام گفتگو قابل ویرایش یا ارسال دوباره است." }, { status: 409 });
  }
  const previous = replaying ? history.slice(0, lastUser) : history;
  const replacedReplies = replaying ? history.slice(lastUser + 1).filter((entry) => entry.role === "assistant").map((entry) => entry.id) : [];
  try {
    if (continued) {
      const last = history.at(-1);
      const completed = last && completeClientTools(last, message);
      if (!completed) return NextResponse.json({ error: "نتیجهٔ اکشن با گفتگو تطبیق ندارد." }, { status: 409 });
      stored = { message: completed.message, inline: new Map() };
      disableTools = completed.disableTools;
    } else if (replaying) {
      const saved = history[lastUser];
      const text = message.parts.find((part) => part.type === "text")?.text;
      if (replay === "edit" && (typeof text !== "string" || !text.trim())) {
        return NextResponse.json({ error: "متن پیام را وارد کنید." }, { status: 400 });
      }
      const parts = replay === "edit" && typeof text === "string"
        ? [...saved.parts.filter((part) => part.type !== "text"), { type: "text" as const, text }]
        : saved.parts;
      const inline = new Map<string, string>();
      for (const part of parts) {
        if (part.type !== "file" || !isInlineModelType(part.mediaType)) continue;
        const key = fileKeyOf(part);
        if (!key?.startsWith(`${ctx.organizationId}/`)) continue;
        const bytes = await fileStorage().read(key);
        inline.set(part.url, `data:${part.mediaType};base64,${Buffer.from(bytes).toString("base64")}`);
      }
      stored = { message: { ...saved, parts }, inline };
    } else {
      stored = await storeAttachments(
        message as unknown as UIMessage,
        (file) => fileStorage().put({ ...file, workspaceId: ctx.organizationId }),
        { workspaceId: ctx.organizationId, read: (key) => fileStorage().read(key) },
      );
    }
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  const resolvedPrevious = !continued ? dismissPendingAskUser(previous) : { messages: previous, updated: [] };
  const transcript = [...resolvedPrevious.messages.filter((entry) => entry.id !== stored.message.id), stored.message];
  const provisionalTitle = !existedChat ? (provisionalTitleFrom(stored.message) ?? "گفتگوی تازه") : null;
  let titlePromise: Promise<string | null> | null = null;
  if (!existedChat) {
    // Start AI title generation in parallel without blocking TTFT; only create the row after validation succeeded.
    titlePromise = generateConversationTitle(stored.message);
    await createConversation(member, "web", { id, title: provisionalTitle });
  }
  await saveMessages(member, id, [...resolvedPrevious.updated, stored.message], "web", replacedReplies);

  if (continued && getNavigation(history[lastUser])) {
    return createUIMessageStreamResponse({
      stream: createUIMessageStream({
        execute: ({ writer }) => {
          writer.write({ type: "start", messageId: stored.message.id });
          writer.write({ type: "start-step" });
          writer.write({ type: "finish-step" });
          writer.write({ type: "finish" });
        },
      }),
    });
  }

  const navigation = getNavigation(stored.message);
  if (navigation) {
    const messageId = crypto.randomUUID();
    const toolCallId = crypto.randomUUID();
    await saveMessages(member, id, [{
      id: messageId,
      role: "assistant",
      parts: [{ type: `tool-${appActionName}`, state: "input-available", toolCallId, input: navigation }],
    }]);
    return createUIMessageStreamResponse({
      stream: createUIMessageStream({
        execute: ({ writer }) => {
          writer.write({ type: "start", messageId });
          writer.write({ type: "tool-input-available", toolName: appActionName, toolCallId, input: navigation });
          writer.write({ type: "finish" });
        },
      }),
    });
  }

  return createUIMessageStreamResponse({
    headers: { "X-Accel-Buffering": "no" },
    stream: createUIMessageStream({
      onError: (error) => error instanceof Error && error.name === "TimeoutError"
        ? "آماده‌سازی حافظه و ابزارها بیش از ۳۰ ثانیه طول کشید. دوباره امتحان کنید."
        : "آماده‌سازی گفتگو انجام نشد. دوباره امتحان کنید.",
      execute: async ({ writer }) => {
        let streamClosed = false;
        if (provisionalTitle) {
          writer.write({ type: "data-chat-title", transient: true, data: { id, title: provisionalTitle } });
        }
        if (titlePromise) {
          void titlePromise.then(async (aiTitle) => {
            if (!aiTitle || aiTitle === provisionalTitle) return;
            await updateConversationTitle(member, id, aiTitle).catch(() => {});
            if (!streamClosed) {
              try {
                writer.write({ type: "data-chat-title", transient: true, data: { id, title: aiTitle } });
              } catch {
                // Stream already closed; DB title is still updated.
              }
            }
          });
        }
        writer.write({ type: "data-progress", transient: true, data: "context" });
        const started = Date.now();
        const connectors = optionalContext(loadWorkspaceMcpTools(ctx), {
          tools: {}, close: async () => {},
        }).then((result) => {
          if (Date.now() - started > 5000) console.warn("[chat] slow connector setup (ms)", Date.now() - started);
          return result;
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        let ready = false;
        try {
          const [memoryPrompt, skillPrompt, directivesPrompt, mcp, aiConfig] = await Promise.race([
            Promise.all([
              loadActiveMemoryPrompt(ctx),
              optionalContext(buildSkillIndexPrompt(ctx), ""),
              buildDirectivesPrompt(ctx, directives),
              connectors,
              optionalContext(resolveActiveAiConfig(ctx), null),
            ]),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new DOMException("Chat setup", "TimeoutError")), 30000);
            }),
          ]);
          ready = true;
          clearTimeout(timer);
          const extraPrompt = [memoryPrompt, skillPrompt, directivesPrompt].filter(Boolean).join("\n\n");
          if (request.signal.aborted) return;
          writer.write({ type: "data-progress", transient: true, data: "model" });
          const stream = await createAgentUIStream({
            agent: createAssistant(
              member, liveSources, currentPage, disableTools, extraPrompt, mcp.tools,
              stored.inline.size > 0 ? "vision" : "agent",
              id,
              request.signal,
              aiConfig,
              canWrite,
            ),
            uiMessages: forModel(transcript, stored.inline),
            originalMessages: transcript as AssistantMessage[],
            generateMessageId: () => crypto.randomUUID(),
            abortSignal: request.signal,
            timeout: { firstChunkMs: 60000, chunkMs: 60000, totalMs: 240000 },
            onEnd: async ({ responseMessage }) => {
              await saveMessages(member, id, [responseMessage]);
            },
            onError: (error) => {
              console.error("[chat] model request failed", error instanceof Error ? error.name : "UnknownError");
              if (isGatewayAccessError(error)) return "سرور اجازهٔ اتصال به گیت‌وی دستیار را ندارد.";
              if (error instanceof Error && error.name === "TimeoutError") return "زمان انتظار برای مدل تمام شد. دوباره امتحان کنید.";
              return "دستیار جواب نداد. دوباره امتحان کنید.";
            },
          });
          await stream.pipeTo(new WritableStream({
            write(chunk) {
              if (chunk.type === "abort" && !request.signal.aborted) {
                writer.write({ type: "error", errorText: "زمان انتظار برای مدل تمام شد. دوباره امتحان کنید." });
              } else {
                writer.write(chunk);
              }
            },
          }));
        } finally {
          streamClosed = true;
          clearTimeout(timer);
          const cleanup = connectors.then((mcp) => mcp.close(), () => undefined)
            .catch(() => console.warn("[chat] connector cleanup failed"));
          if (ready) await cleanup;
        }
      },
    }),
  });
}
