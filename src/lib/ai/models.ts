import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

import { readAiEnv } from "@/lib/env";

export type ModelRole = "agent" | "vision" | "light";

export type AiProviderRuntimeConfig = {
  name: string;
  baseURL: string;
  apiKey: string;
  models: Record<ModelRole, string>;
};

let cached: { provider: ReturnType<typeof createOpenAICompatible>; env: ReturnType<typeof readAiEnv> } | null = null;

function gateway() {
  if (!cached) {
    const env = readAiEnv();
    cached = {
      env,
      provider: createOpenAICompatible({
        name: "llmgateway",
        baseURL: env.baseURL,
        apiKey: env.apiKey,
        includeUsage: true,
        supportsStructuredOutputs: true,
      }),
    };
  }
  return cached;
}

/** The language model configured for a role. Every call goes through the self-hosted gateway. */
export function modelFor(role: ModelRole) {
  const { env, provider } = gateway();
  return provider.chatModel(env.models[role]);
}

/** Resolves a model for a role using an optional workspace provider override, falling back to the default gateway. */
export function modelFromConfig(role: ModelRole, config?: AiProviderRuntimeConfig | null) {
  if (!config) return modelFor(role);
  const provider = createOpenAICompatible({
    name: config.name,
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    includeUsage: true,
    supportsStructuredOutputs: true,
  });
  return provider.chatModel(config.models[role]);
}
