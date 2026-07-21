export type ReviewRuntimeConfig =
  | { provider: "deepseek"; apiKey?: string; tier: "flash" | "pro"; model: "deepseek-v4-flash" | "deepseek-v4-pro"; thinking: boolean; maxTokens: number }
  | { provider: "openai"; apiKey?: string; model: string; reasoning: "low" | "medium" };

export interface ReviewEnvironment {
  REVIEW_PROVIDER?: string;
  REVIEW_MODEL_TIER?: string;
  DEEPSEEK_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_REVIEW_MODEL?: string;
  OPENAI_REVIEW_REASONING?: string;
}

export function reviewRuntimeConfig(env: ReviewEnvironment = process.env as ReviewEnvironment) {
  const provider = env.REVIEW_PROVIDER?.trim().toLowerCase() || "deepseek";
  if (provider === "openai") {
    return {
      provider,
      apiKey: env.OPENAI_API_KEY?.trim(),
      model: env.OPENAI_REVIEW_MODEL?.trim() || "gpt-5.6-terra",
      reasoning: env.OPENAI_REVIEW_REASONING === "medium" ? "medium" as const : "low" as const,
    } satisfies ReviewRuntimeConfig;
  }
  if (provider !== "deepseek") throw new Error(`unsupported_review_provider:${provider}`);
  const configuredTier = env.REVIEW_MODEL_TIER?.trim().toLowerCase() || "flash";
  if (configuredTier !== "flash" && configuredTier !== "pro") {
    throw new Error(`unsupported_review_model_tier:${configuredTier}`);
  }
  const tier = configuredTier;
  return {
    provider,
    apiKey: env.DEEPSEEK_API_KEY?.trim(),
    tier,
    model: tier === "pro" ? "deepseek-v4-pro" : "deepseek-v4-flash",
    thinking: tier === "pro",
    maxTokens: tier === "pro" ? 8_000 : 3_000,
  } satisfies ReviewRuntimeConfig;
}
