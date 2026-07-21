import assert from "node:assert/strict";
import test from "node:test";

import { reviewRuntimeConfig } from "../lib/openai/review-runtime-config.ts";

test("defaults to DeepSeek V4 Flash with thinking disabled", () => {
  assert.deepEqual(reviewRuntimeConfig({ DEEPSEEK_API_KEY: "secret" }), {
    provider: "deepseek",
    apiKey: "secret",
    tier: "flash",
    model: "deepseek-v4-flash",
    thinking: false,
    maxTokens: 3000,
  });
});

test("maps the server-only pro tier to DeepSeek V4 Pro thinking", () => {
  assert.deepEqual(reviewRuntimeConfig({ REVIEW_PROVIDER: "deepseek", REVIEW_MODEL_TIER: "pro" }), {
    provider: "deepseek",
    apiKey: undefined,
    tier: "pro",
    model: "deepseek-v4-pro",
    thinking: true,
    maxTokens: 8000,
  });
});

test("preserves the explicit OpenAI provider configuration", () => {
  assert.deepEqual(reviewRuntimeConfig({
    REVIEW_PROVIDER: "openai",
    OPENAI_API_KEY: "openai-secret",
    OPENAI_REVIEW_MODEL: "gpt-test",
    OPENAI_REVIEW_REASONING: "medium",
  }), {
    provider: "openai",
    apiKey: "openai-secret",
    model: "gpt-test",
    reasoning: "medium",
  });
  assert.throws(() => reviewRuntimeConfig({ REVIEW_PROVIDER: "browser-choice" }), /unsupported_review_provider/);
  assert.throws(() => reviewRuntimeConfig({ REVIEW_MODEL_TIER: "legacy-alias" }), /unsupported_review_model_tier/);
});
