import { createAgentUIStreamResponse, createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";

import { createAssistant, type AssistantMessage } from "@/lib/agent/agent";
import { appActionName, appActionResult } from "@/lib/agent/app-actions";
import { navigationCommand } from "@/lib/agent/navigation-command";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { fileKeyOf, forModel, storeAttachments } from "@/lib/chat/attachments";
import { loadMessages, saveMessages } from "@/lib/chat/conversations";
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

function completeAction(saved: UIMessage, incoming: z.infer<typeof body>["message"]) {
  if (saved.role !== "assistant" || saved.id !== incoming.id) return;
  const outputs = new Map(incoming.parts.flatMap((part) => {
    if (part.type !== `tool-${appActionName}` || part.state !== "output-available") return [];
    const output = appActionResult.safeParse(part.output);
    return output.success ? [[part.toolCallId, output.data] as const] : [];
  }));
  let changed = false;
  const parts = saved.parts.map((part): UIMessage["parts"][number] => {
    if (part.type !== `tool-${appActionName}` || part.state !== "input-available") return part;
    const output = outputs.get(part.toolCallId);
    if (!output) return part;
    changed = true;
    return { ...part, state: "output-available", output };
  });
  if (changed) return { ...saved, parts };
}

export async function POST(request: Request) {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const member = { ...ctx, userId: user.id };
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "درخواست نامعتبر است." }, { status: 400 });

  const { id, message, currentPage, replay } = parsed.data;
  const history = await loadMessages(member, id).catch(() => null);
  if (!history) return NextResponse.json({ error: "گفتگو پیدا نشد." }, { status: 404 });

  let stored: { message: UIMessage; inline: Map<string, string> };
  const continued = message.role === "assistant";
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
      const completed = last && completeAction(last, message);
      if (!completed) return NextResponse.json({ error: "نتیجهٔ اکشن با گفتگو تطبیق ندارد." }, { status: 409 });
      stored = { message: completed, inline: new Map() };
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
        if (part.type !== "file" || !part.mediaType.startsWith("image/")) continue;
        const key = fileKeyOf(part);
        if (!key?.startsWith(`${ctx.organizationId}/`)) continue;
        const bytes = await fileStorage().read(key);
        inline.set(part.url, `data:${part.mediaType};base64,${Buffer.from(bytes).toString("base64")}`);
      }
      stored = { message: { ...saved, parts }, inline };
    } else {
      stored = await storeAttachments(message as unknown as UIMessage, (file) =>
        fileStorage().put({ ...file, workspaceId: ctx.organizationId }),
      );
    }
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  const transcript = [...previous.filter((entry) => entry.id !== stored.message.id), stored.message];
  await saveMessages(member, id, [stored.message], "web", replacedReplies);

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

  const [memoryPrompt, skillPrompt, mcp] = await Promise.all([
    loadActiveMemoryPrompt(ctx),
    buildSkillIndexPrompt(ctx),
    loadWorkspaceMcpTools(ctx),
  ]);
  const extraPrompt = [memoryPrompt, skillPrompt].filter(Boolean).join("\n\n");

  return createAgentUIStreamResponse({
    agent: createAssistant(ctx, liveSources, currentPage, continued, extraPrompt, mcp.tools),
    uiMessages: forModel(transcript, stored.inline),
    originalMessages: transcript as AssistantMessage[],
    generateMessageId: () => crypto.randomUUID(),
    abortSignal: request.signal,
    onEnd: async ({ responseMessage }) => {
      try {
        await saveMessages(member, id, [responseMessage]);
      } finally {
        await mcp.close();
      }
    },
    onError: (error) => {
      void mcp.close();
      console.error("[chat] model request failed", error instanceof Error ? error.name : "UnknownError");
      if (isGatewayAccessError(error)) return "سرور اجازهٔ اتصال به گیت‌وی دستیار را ندارد.";
      return "دستیار جواب نداد. دوباره امتحان کنید.";
    },
  });
}
