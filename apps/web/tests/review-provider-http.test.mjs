import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { afterEach } from "node:test";

import {
  createGroundedReview,
  GroundedReviewError,
  REVIEW_PROVIDER_TIMEOUT_MS,
} from "../lib/openai/grounded-review.ts";

const evidence = JSON.parse(await readFile(new URL("../../../packages/fixtures/sample/cv_evidence.json", import.meta.url), "utf8"));
const review = JSON.parse(await readFile(new URL("../../../packages/fixtures/sample/review.json", import.meta.url), "utf8"));
const liveBundle = JSON.parse(await readFile(new URL("../../../packages/fixtures/sample/live-analysis.json", import.meta.url), "utf8"));
const originalFetch = globalThis.fetch;
const originalEnvironment = {
  REVIEW_PROVIDER: process.env.REVIEW_PROVIDER,
  REVIEW_MODEL_TIER: process.env.REVIEW_MODEL_TIER,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENAI_REVIEW_MODEL: process.env.OPENAI_REVIEW_MODEL,
  OPENAI_REVIEW_REASONING: process.env.OPENAI_REVIEW_REASONING,
};

function restore(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of Object.entries(originalEnvironment)) restore(name, value);
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("sends bounded non-thinking DeepSeek V4 Flash requests and records usage", async () => {
  process.env.REVIEW_PROVIDER = "deepseek";
  process.env.REVIEW_MODEL_TIER = "flash";
  process.env.DEEPSEEK_API_KEY = "deepseek-test-secret";
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({
      id: "ds-response-1",
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(review) } }],
      usage: { prompt_tokens: 110, completion_tokens: 45, completion_tokens_details: { reasoning_tokens: 0 } },
    });
  };

  const result = await createGroundedReview(evidence, "job-private-id");
  assert.equal(request.url, "https://api.deepseek.com/chat/completions");
  assert.equal(request.init.signal instanceof AbortSignal, true);
  assert.equal(request.body.model, "deepseek-v4-flash");
  assert.deepEqual(request.body.thinking, { type: "disabled" });
  assert.equal(request.body.reasoning_effort, undefined);
  assert.equal(request.body.max_tokens, 3000);
  assert.equal(request.body.response_format.type, "json_object");
  assert.match(request.body.user_id, /^sendsei_[a-f0-9]{32}$/);
  assert.equal(request.body.user_id.includes("job-private-id"), false);
  assert.deepEqual(result.usage, { inputTokens: 110, outputTokens: 45, reasoningTokens: 0 });
  assert.equal(result.response_id, "ds-response-1");
  assert.equal(REVIEW_PROVIDER_TIMEOUT_MS, 120_000);
});

test("enables high-effort thinking only for DeepSeek V4 Pro", async () => {
  process.env.REVIEW_PROVIDER = "deepseek";
  process.env.REVIEW_MODEL_TIER = "pro";
  process.env.DEEPSEEK_API_KEY = "deepseek-test-secret";
  let body;
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body);
    return jsonResponse({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(review) } }] });
  };
  await createGroundedReview(evidence, "job-private-id");
  assert.equal(body.model, "deepseek-v4-pro");
  assert.deepEqual(body.thinking, { type: "enabled" });
  assert.equal(body.reasoning_effort, "high");
  assert.equal(body.max_tokens, 8000);
});

test("keeps OpenAI structured output server-side and accounts for reasoning tokens", async () => {
  process.env.REVIEW_PROVIDER = "openai";
  process.env.OPENAI_API_KEY = "openai-test-secret";
  process.env.OPENAI_REVIEW_MODEL = "gpt-test";
  process.env.OPENAI_REVIEW_REASONING = "medium";
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({
      id: "oa-response-1",
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(review) }] }],
      usage: { input_tokens: 90, output_tokens: 30, output_tokens_details: { reasoning_tokens: 12 } },
    });
  };
  const result = await createGroundedReview(evidence, "job-private-id");
  assert.equal(request.url, "https://api.openai.com/v1/responses");
  assert.equal(request.body.model, "gpt-test");
  assert.equal(request.body.store, false);
  assert.equal(request.body.text.format.type, "json_schema");
  assert.equal(request.body.text.format.strict, true);
  assert.deepEqual(result.usage, { inputTokens: 90, outputTokens: 30, reasoningTokens: 12 });
});

test("rejects malformed and empty provider JSON instead of displaying it", async () => {
  process.env.REVIEW_PROVIDER = "deepseek";
  process.env.DEEPSEEK_API_KEY = "deepseek-test-secret";
  for (const content of ["not-json", ""]) {
    globalThis.fetch = async () => jsonResponse({ choices: [{ finish_reason: "stop", message: { content } }] });
    await assert.rejects(
      createGroundedReview(evidence, "job-private-id"),
      (error) => error instanceof GroundedReviewError && error.code === "invalid_model_output",
    );
  }
});

test("rejects a review that changes the evidence contract version", async () => {
  process.env.REVIEW_PROVIDER = "deepseek";
  process.env.DEEPSEEK_API_KEY = "deepseek-test-secret";
  const mismatched = { ...review, contract_version: "0.2.0" };
  globalThis.fetch = async () => jsonResponse({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(mismatched) } }],
  });

  await assert.rejects(
    createGroundedReview(evidence, "job-private-id"),
    (error) => error instanceof GroundedReviewError && error.code === "invalid_model_output",
  );
});

test("retries and rejects a v0.2 review that leaves phases and metrics unexplained", async () => {
  process.env.REVIEW_PROVIDER = "deepseek";
  process.env.DEEPSEEK_API_KEY = "deepseek-test-secret";
  const undercovered = {
    ...liveBundle.review,
    timeline_marks: liveBundle.review.timeline_marks.slice(0, 1),
  };
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(undercovered) } }],
    });
  };

  await assert.rejects(
    createGroundedReview(liveBundle.evidence, "job-private-id"),
    (error) => error instanceof GroundedReviewError && error.code === "invalid_model_output",
  );
  assert.equal(calls, 3);
});
