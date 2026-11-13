import { describe, expect, it } from "vitest";

import { readAiEnv, readAuthEnv, readStorageEnv } from "./env";

describe("auth env", () => {
  it("keeps sign-up closed unless SIGNUP_ENABLED is exactly true", () => {
    expect(readAuthEnv({}).signupEnabled).toBe(false);
    expect(readAuthEnv({ SIGNUP_ENABLED: "1" }).signupEnabled).toBe(false);
    expect(readAuthEnv({ SIGNUP_ENABLED: "true" }).signupEnabled).toBe(true);
  });

  it("reads extra trusted origins as a comma-separated list", () => {
    expect(readAuthEnv({}).trustedOrigins).toEqual([]);
    expect(
      readAuthEnv({ BETTER_AUTH_TRUSTED_ORIGINS: "http://localhost:3100, https://stock.solop.ir" }).trustedOrigins,
    ).toEqual(["http://localhost:3100", "https://stock.solop.ir"]);
  });
});

describe("ai env", () => {
  it("defaults to the self-hosted gateway and the avalai models", () => {
    const env = readAiEnv({ LLM_GATEWAY_API_KEY: "k" });
    expect(env.baseURL).toBe("https://gateway.solop.ir/v1");
    expect(env.models).toEqual({
      agent: "avalai/claude-sonnet-5",
      vision: "avalai/gemini-3.6-flash",
      light: "avalai/gemini-3.1-flash-lite",
    });
  });

  it("lets each model role be overridden", () => {
    const env = readAiEnv({ LLM_GATEWAY_API_KEY: "k", MODEL_VISION: "avalai/gpt-5.4-mini" });
    expect(env.models.vision).toBe("avalai/gpt-5.4-mini");
    expect(env.models.agent).toBe("avalai/claude-sonnet-5");
  });

  it("refuses to start without an API key", () => {
    expect(() => readAiEnv({})).toThrow(/LLM_GATEWAY_API_KEY/);
  });
});

describe("storage env", () => {
  it("reads the S3 settings and defaults to the private stock bucket", () => {
    const env = readStorageEnv({
      S3_ENDPOINT: "https://minio.example.ir",
      S3_ACCESS_KEY_ID: "a",
      S3_SECRET_ACCESS_KEY: "b",
    });
    expect(env).toEqual({
      endpoint: "https://minio.example.ir",
      region: "us-east-1",
      bucket: "stock",
      accessKeyId: "a",
      secretAccessKey: "b",
    });
  });

  it("names the missing variable when storage is not configured", () => {
    expect(() => readStorageEnv({ S3_ENDPOINT: "https://m" })).toThrow(/S3_ACCESS_KEY_ID/);
  });
});
