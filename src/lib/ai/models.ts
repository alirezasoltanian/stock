import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

import { readAiEnv } from "@/lib/env";

export type ModelRole = "agent" | "vision" | "light";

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
