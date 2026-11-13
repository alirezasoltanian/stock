import { z } from "zod";

type Source = Record<string, string | undefined>;

function parse<T extends z.ZodType>(schema: T, source: Source): z.output<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const missing = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid or missing environment variables: ${missing}`);
  }
  return result.data;
}

const authSchema = z.object({
  SIGNUP_ENABLED: z.string().optional(),
  BETTER_AUTH_TRUSTED_ORIGINS: z.string().optional(),
});

export function readAuthEnv(source: Source = process.env) {
  const env = parse(authSchema, source);
  return {
    signupEnabled: env.SIGNUP_ENABLED === "true",
    trustedOrigins: (env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}

const aiSchema = z.object({
  LLM_GATEWAY_URL: z.url().default("https://gateway.solop.ir/v1"),
  LLM_GATEWAY_API_KEY: z.string().min(1),
  MODEL_AGENT: z.string().min(1).default("avalai/claude-sonnet-5"),
  MODEL_VISION: z.string().min(1).default("avalai/gemini-3.6-flash"),
  MODEL_LIGHT: z.string().min(1).default("avalai/gemini-3.1-flash-lite"),
});

export function readAiEnv(source: Source = process.env) {
  const env = parse(aiSchema, source);
  return {
    baseURL: env.LLM_GATEWAY_URL,
    apiKey: env.LLM_GATEWAY_API_KEY,
    models: {
      agent: env.MODEL_AGENT,
      vision: env.MODEL_VISION,
      light: env.MODEL_LIGHT,
    },
  };
}

const storageSchema = z.object({
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("stock"),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
});

export function readStorageEnv(source: Source = process.env) {
  const env = parse(storageSchema, source);
  return {
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  };
}
