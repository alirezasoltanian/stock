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
  workspaceCtx: async () => ({ ctx: { organizationId: "org" }, user: { id: "u" } }),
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
