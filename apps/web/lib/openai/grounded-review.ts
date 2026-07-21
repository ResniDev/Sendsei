import type { CvEvidence, Review } from "@sendsei/contracts";
import { validateGroundedReviewOutput, validateReviewReferences } from "@sendsei/contracts";
import { reviewOutputSchema } from "./review-output-schema.ts";
import { reviewRuntimeConfig, type ReviewRuntimeConfig } from "./review-runtime-config.ts";
export { reviewRuntimeConfig } from "./review-runtime-config.ts";

const SYSTEM_INSTRUCTIONS = `You are Sendsei's evidence-grounded bouldering review engine.

Use only the supplied evidence, IDs, observable metrics, and images you were actually given. Never invent an ID.
Keep observation and inference separate. An observation must describe visible evidence or supplied measurements. An inference must be qualified and include alternatives when evidence is not conclusive.
Never claim measured force, strength, fatigue, injury risk, 3D depth, definitive causality, route grade, or send probability.
Identify the earliest defensible divergence, not the most dramatic later failure.
Return exactly one concise coaching cue and one safe drill. If the relevant evidence is insufficient, say so explicitly and avoid a causal conclusion.
All phase_id, frame_id, and metric_id values must exactly match the supplied JSON.
When the evidence has no reference attempt, first_divergence.reference_frame_id must be null.
Create one chronological timeline mark for every failed-attempt phase. Use each mark to synthesize that phase's contacts, established or released holds, flags, evidence quality, and relevant metrics without inventing measurements.
Across the summary and timeline marks, cover the full observed hold sequence, every deterministic flag, every key moment, and every relevant metric. Prefer concise synthesis over repeating raw JSON, and keep uncited or low-quality signals qualified.
Return the exact contract_version from the supplied evidence document.`;

export const REVIEW_PROVIDER_TIMEOUT_MS = 120_000;

type OpenAIContent =
  | { type: "input_text"; text: string }
  | { type: "input_image"; image_url: string; detail: "high" };

type OpenAIResponseBody = {
  id?: string;
  error?: { message?: string };
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string; refusal?: string }>;
  }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    output_tokens_details?: { reasoning_tokens?: number };
  };
};

type DeepSeekResponseBody = {
  id?: string;
  error?: { message?: string };
  choices?: Array<{
    finish_reason?: string;
    message?: { content?: string | null };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
};

export interface ReviewUsage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
}

export interface GroundedReviewResult {
  review: Review;
  provider: "openai" | "deepseek";
  model: string;
  response_id?: string;
  usage?: ReviewUsage;
}

export class GroundedReviewError extends Error {
  readonly code: "review_not_configured" | "review_failed" | "invalid_model_output";
  readonly retryable: boolean;
  readonly details: string[];

  constructor(
    message: string,
    code: "review_not_configured" | "review_failed" | "invalid_model_output",
    retryable: boolean,
    details: string[] = [],
  ) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}

async function safetyIdentifier(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `sendsei_${Array.from(new Uint8Array(digest)).slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function evidenceContent(evidence: CvEvidence): OpenAIContent[] {
  const content: OpenAIContent[] = [{
    type: "input_text",
    text: `Review this validated CV evidence document. Treat its limitations as binding.\n\n${JSON.stringify(evidence)}`,
  }];
  for (const frame of evidence.evidence_frames.slice(0, 12)) {
    if (frame.image_url.startsWith("https://")) {
      content.push({ type: "input_image", image_url: frame.image_url, detail: "high" });
    }
  }
  return content;
}

function extractOpenAIOutputText(body: OpenAIResponseBody): string | null {
  for (const item of body.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (part.type === "refusal" && part.refusal) {
        throw new GroundedReviewError(part.refusal, "review_failed", false);
      }
      if (part.type === "output_text" && part.text) return part.text;
    }
  }
  return null;
}

function validateReviewText(text: string | null, evidence: CvEvidence): Review {
  if (!text) throw new GroundedReviewError("The model returned no structured review.", "invalid_model_output", false);
  let review: Review;
  try {
    review = JSON.parse(text) as Review;
  } catch {
    throw new GroundedReviewError("The model review was not valid JSON.", "invalid_model_output", false);
  }
  if (review.contract_version !== evidence.contract_version) {
    throw new GroundedReviewError(
      "The model review used a different evidence contract version.",
      "invalid_model_output",
      false,
    );
  }
  const references = validateReviewReferences(evidence, review);
  if (!references.valid) {
    throw new GroundedReviewError("The model review cited evidence that does not exist.", "invalid_model_output", false, references.errors);
  }
  if (evidence.contract_version === "0.2.0") {
    const failedPhases = evidence.attempts.failed.phases;
    const markedPhases = new Set(review.timeline_marks.map((mark) => mark.phase_id));
    const citedMetrics = new Set([
      ...review.first_divergence.metric_ids,
      ...review.timeline_marks.flatMap((mark) => mark.metric_ids),
    ]);
    const allMetricIds = failedPhases.flatMap((phase) => phase.metrics.map((metric) => metric.id));
    const flaggedMetricIds = failedPhases.flatMap((phase) =>
      (phase.flags ?? []).flatMap((flag) => flag.metric_ids),
    );
    const missingPhases = failedPhases.filter((phase) => !markedPhases.has(phase.phase_id));
    const missingFlagMetrics = flaggedMetricIds.filter((metricId) => !citedMetrics.has(metricId));
    const coverage = allMetricIds.length
      ? allMetricIds.filter((metricId) => citedMetrics.has(metricId)).length / allMetricIds.length
      : 1;
    const coverageErrors = [
      ...(missingPhases.length ? [`timeline_marks must cover phases: ${missingPhases.map((phase) => phase.phase_id).join(", ")}`] : []),
      ...(missingFlagMetrics.length ? [`timeline_marks must cite flagged metrics: ${[...new Set(missingFlagMetrics)].join(", ")}`] : []),
      ...(coverage < 0.6 ? [`metric citation coverage ${Math.round(coverage * 100)}% is below 60%`] : []),
    ];
    if (coverageErrors.length) {
      throw new GroundedReviewError(
        "The model review did not cover enough of the collected CV evidence.",
        "invalid_model_output",
        true,
        coverageErrors,
      );
    }
  }
  const bundleValidation = validateGroundedReviewOutput({
    contract_version: evidence.contract_version,
    job_id: "review-request",
    generated_at: new Date().toISOString(),
    evidence,
    review,
  });
  if (!bundleValidation.valid) {
    throw new GroundedReviewError("The model review did not satisfy the grounded result contract.", "invalid_model_output", false, bundleValidation.errors);
  }
  return review;
}

async function readResponseJson<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw new GroundedReviewError("The review provider returned an unreadable response.", "review_failed", response.status >= 500);
  }
}

async function createOpenAIReview(
  evidence: CvEvidence,
  userIdentifier: string,
  config: Extract<ReviewRuntimeConfig, { provider: "openai" }>,
): Promise<GroundedReviewResult> {
  if (!config.apiKey) throw new GroundedReviewError("The OpenAI review service is not configured yet.", "review_not_configured", false);
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.model,
        reasoning: { effort: config.reasoning },
        instructions: SYSTEM_INSTRUCTIONS,
        input: [{ role: "user", content: evidenceContent(evidence) }],
        text: { format: { type: "json_schema", name: "sendsei_review", strict: true, schema: reviewOutputSchema }, verbosity: "low" },
        safety_identifier: await safetyIdentifier(userIdentifier),
        store: false,
        max_output_tokens: 3_000,
      }),
      signal: AbortSignal.timeout(REVIEW_PROVIDER_TIMEOUT_MS),
    });
  } catch {
    throw new GroundedReviewError("The OpenAI review service could not be reached.", "review_failed", true);
  }
  const body = await readResponseJson<OpenAIResponseBody>(response);
  if (!response.ok) throw new GroundedReviewError(body.error?.message || "The OpenAI review request failed.", "review_failed", response.status >= 500);
  return {
    review: validateReviewText(extractOpenAIOutputText(body), evidence),
    provider: "openai",
    model: config.model,
    ...(body.id ? { response_id: body.id } : {}),
    ...(body.usage ? { usage: {
      inputTokens: body.usage.input_tokens,
      outputTokens: body.usage.output_tokens,
      reasoningTokens: body.usage.output_tokens_details?.reasoning_tokens,
    } } : {}),
  };
}

async function createDeepSeekReview(
  evidence: CvEvidence,
  userIdentifier: string,
  config: Extract<ReviewRuntimeConfig, { provider: "deepseek" }>,
): Promise<GroundedReviewResult> {
  if (!config.apiKey) throw new GroundedReviewError("The DeepSeek review service is not configured yet.", "review_not_configured", false);
  const schemaPrompt = `${SYSTEM_INSTRUCTIONS}\n\nReturn one JSON object and no prose. It must match this JSON Schema: ${JSON.stringify(reviewOutputSchema)}\nfirst_divergence is required and must contain a real failed phase/frame from the evidence. If evidence is thin, choose the earliest defensible phase and lower evidence_quality. DeepSeek receives structured CV evidence only. Do not claim to have visually inspected image URLs.`;
  let response: Response;
  try {
    response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: schemaPrompt },
          { role: "user", content: `Review this validated CV evidence JSON. Treat its limitations as binding.\n\n${JSON.stringify(evidence)}` },
        ],
        response_format: { type: "json_object" },
        thinking: { type: config.thinking ? "enabled" : "disabled" },
        ...(config.thinking ? { reasoning_effort: "high" } : {}),
        max_tokens: config.maxTokens,
        stream: false,
        user_id: await safetyIdentifier(userIdentifier),
      }),
      signal: AbortSignal.timeout(REVIEW_PROVIDER_TIMEOUT_MS),
    });
  } catch {
    throw new GroundedReviewError("The DeepSeek review service could not be reached.", "review_failed", true);
  }
  const body = await readResponseJson<DeepSeekResponseBody>(response);
  if (!response.ok) throw new GroundedReviewError(body.error?.message || "The DeepSeek review request failed.", "review_failed", response.status >= 500);
  const choice = body.choices?.[0];
  if (choice?.finish_reason === "length") {
    throw new GroundedReviewError("The DeepSeek review exceeded its output limit.", "invalid_model_output", false);
  }
  return {
    review: validateReviewText(choice?.message?.content ?? null, evidence),
    provider: "deepseek",
    model: config.model,
    ...(body.id ? { response_id: body.id } : {}),
    ...(body.usage ? { usage: {
      inputTokens: body.usage.prompt_tokens,
      outputTokens: body.usage.completion_tokens,
      reasoningTokens: body.usage.completion_tokens_details?.reasoning_tokens,
    } } : {}),
  };
}

export async function createGroundedReview(evidence: CvEvidence, userIdentifier: string): Promise<GroundedReviewResult> {
  let config: ReviewRuntimeConfig;
  try {
    config = reviewRuntimeConfig();
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith("unsupported_review_provider:")
      ? `Unsupported review provider: ${error.message.split(":", 2)[1]}.`
      : "The review provider is not configured.";
    throw new GroundedReviewError(message, "review_not_configured", false);
  }
  const runOnce = () => config.provider === "openai"
    ? createOpenAIReview(evidence, userIdentifier, config)
    : createDeepSeekReview(evidence, userIdentifier, config);

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await runOnce();
    } catch (error) {
      lastError = error;
      const canRetry = error instanceof GroundedReviewError
        && (error.code === "invalid_model_output" || (error.code === "review_failed" && error.retryable));
      if (!canRetry || attempt === 2) throw error;
    }
  }
  throw lastError;
}
