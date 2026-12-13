import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/auth/workspace-ctx", () => ({
  ForbiddenError: class extends Error {},
  workspaceCtx: async () => ({}),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function recordingRequest(type = "audio/webm") {
  const form = new FormData();
  form.set("file", new File(["recording"], "voice", { type }));
  return new Request("http://localhost/api/chat/transcribe", { method: "POST", body: form });
}

describe("chat transcription", () => {
  it("uses the configured gateway and returns only the Persian draft", async () => {
    vi.stubEnv("LLM_GATEWAY_URL", "https://gateway.example/v1/");
    vi.stubEnv("LLM_GATEWAY_API_KEY", "test-token");
    vi.stubEnv("MODEL_TRANSCRIPTION", "test-model");
    const fetchGateway = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      Response.json({ text: " خلاصه پورتفولیو ", usage: { seconds: 2 } }),
    );
    vi.stubGlobal("fetch", fetchGateway);
    const response = await POST(recordingRequest());
    expect(await response.json()).toEqual({ text: "خلاصه پورتفولیو" });
    const [url, options] = fetchGateway.mock.calls[0];
    expect(url).toBe("https://gateway.example/v1/audio/transcriptions");
    expect(options.headers).toEqual({ Authorization: "Bearer test-token" });
    expect((options.body as FormData).get("language")).toBe("fa");
    expect((options.body as FormData).get("model")).toBe("test-model");
    expect(((options.body as FormData).get("file") as File).name).toBe("recording.webm");
  });

  it("returns an explicit configuration error when the model is missing", async () => {
    vi.stubEnv("MODEL_TRANSCRIPTION", "");
    expect((await POST(recordingRequest())).status).toBe(503);
  });
});
