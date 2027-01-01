import { beforeEach, expect, it, vi } from "vitest";

import { POST } from "./route";
import { createAssistant } from "@/lib/agent/agent";
import {
  createConversation,
  findConversationAccess,
  loadMessages,
  saveMessages,
  updateConversationTitle,
} from "@/lib/chat/conversations";
import { generateConversationTitle } from "@/lib/chat/title";

vi.mock("@/lib/auth/workspace-ctx", () => ({
  workspaceCtx: async () => ({ ctx: { organizationId: "org" }, user: { id: "u" }, workspace: { id: "org", role: "owner" } }),
}));
vi.mock("@/lib/chat/conversations", () => ({
  findConversationAccess: vi.fn<() => Promise<"owned" | "missing" | "forbidden">>(async () => "owned"),
  createConversation: vi.fn<() => Promise<unknown>>(),
  provisionalTitleFrom: vi.fn<() => string>(() => "عنوان موقت"),
  updateConversationTitle: vi.fn<() => Promise<void>>(async () => {}),
  loadMessages: vi.fn<() => Promise<unknown[]>>(async () => []),
  saveMessages: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/lib/chat/title", () => ({
  generateConversationTitle: vi.fn<() => Promise<string | null>>(async () => "تحلیل خرید ثمسکن"),
}));
vi.mock("@/lib/storage", () => ({ fileStorage: () => ({ read: async () => Buffer.from("png") }) }));
vi.mock("@/lib/market/sources", () => ({ liveSources: {} }));
vi.mock("@/lib/chat/directives-prompt", () => ({ buildDirectivesPrompt: async () => "" }));
vi.mock("@/lib/memory/service", () => ({ loadActiveMemoryPrompt: async () => "" }));
vi.mock("@/lib/skills/service", () => ({ buildSkillIndexPrompt: async () => "" }));
vi.mock("@/lib/connectors/service", () => ({
  loadWorkspaceMcpTools: async () => ({ tools: {}, close: vi.fn<() => Promise<void>>() }),
}));
vi.mock("@/lib/ai/providers", () => ({
  resolveActiveAiConfig: async () => null,
}));
vi.mock("@/lib/agent/agent", async () => {
  const { ToolLoopAgent } = await import("ai");
  const { MockLanguageModelV4 } = await import("ai/test");
  return { createAssistant: vi.fn<(...args: unknown[]) => unknown>(() => new ToolLoopAgent({
    model: new MockLanguageModelV4({
      doStream: async () => ({ stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "error", error: new Error("offline") });
          controller.close();
        },
      }) }),
    }),
  })) };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(findConversationAccess).mockResolvedValue("owned");
  vi.mocked(loadMessages).mockResolvedValue([]);
  vi.mocked(generateConversationTitle).mockResolvedValue("تحلیل خرید ثمسکن");
});

it("streams transient preparation and model status before a failed image response", async () => {
  const response = await POST(new Request("http://localhost/api/chat", {
    method: "POST",
    body: JSON.stringify({
      id: crypto.randomUUID(),
      message: { id: "m", role: "user", parts: [
        { type: "file", mediaType: "image/png", url: "/api/files/org/2026/12/test.png" },
        { type: "text", text: "خرید ثمسکن طبق تصویر" },
      ] },
    }),
  }));
  const body = await response.text();
  expect(response.status).toBe(200);
  expect(vi.mocked(createAssistant).mock.calls.at(-1)?.[6]).toBe("vision");
  expect(body).toMatch(/data-progress.*"transient":true.*context[\s\S]*data-progress.*model[\s\S]*"type":"error"/);
});

it("lazily creates a new conversation on first message, skips loadMessages, and streams provisional + AI titles", async () => {
  vi.mocked(findConversationAccess).mockResolvedValue("missing");
  const chatId = crypto.randomUUID();
  const response = await POST(new Request("http://localhost/api/chat", {
    method: "POST",
    body: JSON.stringify({
      id: chatId,
      message: { id: "m1", role: "user", parts: [{ type: "text", text: "قیمت فولاد چنده؟" }] },
    }),
  }));
  const body = await response.text();
  expect(response.status).toBe(200);
  expect(loadMessages).not.toHaveBeenCalled();
  expect(createConversation).toHaveBeenCalledWith({ organizationId: "org", userId: "u" }, "web", {
    id: chatId,
    title: "عنوان موقت",
  });
  expect(saveMessages).toHaveBeenCalledWith(
    { organizationId: "org", userId: "u" },
    chatId,
    [expect.objectContaining({ id: "m1", role: "user" })],
    "web",
    [],
  );
  expect(body).toContain("data-chat-title");
  expect(body).toContain("عنوان موقت");
  expect(updateConversationTitle).toHaveBeenCalledWith({ organizationId: "org", userId: "u" }, chatId, "تحلیل خرید ثمسکن");
});

it("rejects forbidden conversation IDs without creating a row", async () => {
  vi.mocked(findConversationAccess).mockResolvedValue("forbidden");
  const response = await POST(new Request("http://localhost/api/chat", {
    method: "POST",
    body: JSON.stringify({
      id: crypto.randomUUID(),
      message: { id: "m2", role: "user", parts: [{ type: "text", text: "سلام" }] },
    }),
  }));
  expect(response.status).toBe(404);
  expect(createConversation).not.toHaveBeenCalled();
});

it("completes ask_user tool output and resumes the assistant with tools still enabled", async () => {
  const chatId = crypto.randomUUID();
  vi.mocked(loadMessages).mockResolvedValue([
    { id: "u1", role: "user", parts: [{ type: "text", text: "دو تا سهمم رو بررسی کن" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-ask_user",
          toolCallId: "tc-ask-1",
          state: "input-available",
          input: {
            questions: [
              {
                id: "symbols",
                type: "multi",
                title: "کدام نمادها بررسی شوند؟",
                options: [
                  { id: "folad", label: "فولاد" },
                  { id: "payazd", label: "پیزد" },
                ],
              },
            ],
          },
        },
      ],
    },
  ]);

  const response = await POST(new Request("http://localhost/api/chat", {
    method: "POST",
    body: JSON.stringify({
      id: chatId,
      message: {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-ask_user",
            toolCallId: "tc-ask-1",
            state: "output-available",
            output: {
              answers: { symbols: { choices: ["folad", "payazd"] } },
              summary: [{ id: "symbols", question: "کدام نمادها بررسی شوند؟", answer: "فولاد، پیزد" }],
            },
          },
        ],
      },
    }),
  }));

  await response.text();
  expect(response.status).toBe(200);
  // 4th arg to createAssistant is disableTools: must be false after ask_user so the agent can call follow-up tools.
  expect(vi.mocked(createAssistant).mock.calls.at(-1)?.[3]).toBe(false);
  expect(saveMessages).toHaveBeenCalledWith(
    { organizationId: "org", userId: "u" },
    chatId,
    [
      expect.objectContaining({
        id: "a1",
        role: "assistant",
        parts: [expect.objectContaining({ type: "tool-ask_user", state: "output-available" })],
      }),
    ],
    "web",
    [],
  );
});

it("auto-dismisses a pending ask_user card when the user sends a regular text message instead", async () => {
  const chatId = "33333333-3333-4333-8333-333333333333";
  vi.mocked(findConversationAccess).mockResolvedValueOnce("owned");
  vi.mocked(loadMessages).mockResolvedValueOnce([
    { id: "u1", role: "user", parts: [{ type: "text", text: "بررسی کن" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-ask_user",
          toolCallId: "tc-ask-pending",
          state: "input-available",
          input: {
            questions: [
              { id: "symbols", title: "کدام نمادها؟", type: "multi", options: [{ id: "folad", label: "فولاد" }] },
            ],
          },
        },
      ],
    },
  ]);

  const response = await POST(new Request("http://localhost/api/chat", {
    method: "POST",
    body: JSON.stringify({
      id: chatId,
      message: { id: "u2", role: "user", parts: [{ type: "text", text: "فقط فولاد را بررسی کن" }] },
    }),
  }));

  await response.text();
  expect(response.status).toBe(200);
  expect(saveMessages).toHaveBeenCalledWith(
    { organizationId: "org", userId: "u" },
    chatId,
    [
      expect.objectContaining({
        id: "a1",
        parts: [expect.objectContaining({ type: "tool-ask_user", state: "output-available", output: expect.objectContaining({ dismissed: true }) })],
      }),
      expect.objectContaining({ id: "u2", role: "user" }),
    ],
    "web",
    [],
  );
});
