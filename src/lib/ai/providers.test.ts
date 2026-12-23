import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { organization } from "@/db/schema";
import { createTestDb } from "@/test/db";

import {
  activateAiProviderProfile,
  createAiProviderProfile,
  deleteAiProviderProfile,
  listAiProviderProfiles,
  resolveActiveAiConfig,
  validateProviderBaseUrl,
} from "./providers";

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: testDb.db, organizationId: "org-ai", userId: null });

const prevEnv = {
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
  LLM_GATEWAY_URL: process.env.LLM_GATEWAY_URL,
  LLM_GATEWAY_API_KEY: process.env.LLM_GATEWAY_API_KEY,
};

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.LLM_GATEWAY_URL = "https://gateway.solop.ir/v1";
  process.env.LLM_GATEWAY_API_KEY = "gw-secret-key";

  testDb = await createTestDb();
  await testDb.db.insert(organization).values({ id: "org-ai", name: "AI Org", slug: "ai-org", createdAt: new Date() });
}, 60_000);

afterAll(async () => {
  process.env.ENCRYPTION_KEY = prevEnv.ENCRYPTION_KEY;
  process.env.LLM_GATEWAY_URL = prevEnv.LLM_GATEWAY_URL;
  process.env.LLM_GATEWAY_API_KEY = prevEnv.LLM_GATEWAY_API_KEY;
  await testDb.close();
});

describe("AI provider profiles", () => {
  it("rejects SSRF metadata URLs and non-http protocols", () => {
    expect(() => validateProviderBaseUrl("http://169.254.169.254/latest")).toThrow("مجاز نیست");
    expect(() => validateProviderBaseUrl("file:///etc/passwd")).toThrow("http و https");
    expect(validateProviderBaseUrl("https://openrouter.ai/api/v1/")).toBe("https://openrouter.ai/api/v1");
  });

  it("creates server-gateway and encrypted BYOK profiles, switches active profile, and reverts to default", async () => {
    expect(await resolveActiveAiConfig(ws())).toBeNull();

    const gwProfile = await createAiProviderProfile(ws(), {
      name: "گیت‌وی — GPT-5",
      useServerGateway: true,
      agentModel: "avalai/gpt-5",
      activate: true,
    });
    expect(gwProfile.isActive).toBe(true);
    expect(gwProfile.hasApiKey).toBe(false);

    const activeGw = await resolveActiveAiConfig(ws());
    expect(activeGw).toMatchObject({
      baseURL: "https://gateway.solop.ir/v1",
      apiKey: "gw-secret-key",
      models: { agent: "avalai/gpt-5" },
    });

    const byokProfile = await createAiProviderProfile(ws(), {
      name: "OpenRouter شخصی",
      useServerGateway: false,
      baseUrl: "https://openrouter.ai/api/v1/",
      apiKey: "sk-or-secret-123",
      agentModel: "openai/gpt-5",
      visionModel: "google/gemini-2.5-flash",
      activate: true,
    });
    expect(byokProfile.hasApiKey).toBe(true);
    expect(byokProfile.isActive).toBe(true);

    // Listing never exposes decrypted key; old profile was deactivated atomically
    const all = await listAiProviderProfiles(ws());
    expect(all.find((p) => p.id === gwProfile.id)?.isActive).toBe(false);
    expect(all.find((p) => p.id === byokProfile.id)?.isActive).toBe(true);

    const activeByok = await resolveActiveAiConfig(ws());
    expect(activeByok).toMatchObject({
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: "sk-or-secret-123",
      models: { agent: "openai/gpt-5", vision: "google/gemini-2.5-flash", light: "openai/gpt-5" },
    });

    // Reverting to null returns to server `.env` default
    await activateAiProviderProfile(ws(), null);
    expect(await resolveActiveAiConfig(ws())).toBeNull();

    await deleteAiProviderProfile(ws(), gwProfile.id);
    await deleteAiProviderProfile(ws(), byokProfile.id);
  });
});
