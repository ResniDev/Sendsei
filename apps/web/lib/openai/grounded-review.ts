import type { CvEvidence, Review } from "@sendsei/contracts";
import { validateGroundedReviewOutput, validateReviewReferences } from "@sendsei/contracts";
import { reviewOutputSchema } from "./review-output-schema";

const SYSTEM_INSTRUCTIONS = `You are Sendsei's evidence-grounded bouldering review engine.

Use only the supplied evidence, IDs, observable metrics, and images. Never invent an ID.
Keep observation and inference separate. An observation must describe visible evidence or supplied measurements. An inference must be qualified and include alternatives when evidence is not conclusive.
Never claim measured force, strength, fatigue, injury risk, 3D depth, definitive causality, route grade, or send probability.
Identify the earliest defensible divergence, not the most dramatic later failure.
Return exactly one concise coaching cue and one safe drill. If the relevant evidence is insufficient, say so explicitly and avoid a causal conclusion.
All phase_id, frame_id, and metric_id values must exactly match the supplied JSON.`;

type OpenAIContent =
  | { type: "input_text"; text: string }
  | { type: "input_image"; image_url: string; detail: "high" };

type OpenAIResponseBody = {
  error?: { message?: string };
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string; refusal?: string }>;
  }>;
};

export class GroundedReviewError extends Error {
  // Plain fields rather than TypeScript parameter properties: the latter need
  // type-directed emit, which Node's --experimental-strip-types cannot do, and
  // that is how the tests import this module.
  readonly code: "openai_not_configured" | "review_failed" | "invalid_model_output";
  readonly retryable: boolean;
  readonly details: string[];

  constructor(
    message: string,
    code: "openai_not_configured" | "review_failed" | "invalid_model_output",
    retryable: boolean,
    details: string[] = [],
  ) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}

async function safetyIdentifier(sessionId: string): Promise<string> {
  const bytes = new TextEncoder().encode(sessionId);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `sendsei_${Array.from(new Uint8Array(digest)).slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function evidenceContent(evidence: CvEvidence): OpenAIContent[] {
  const content: OpenAIContent[] = [
    {
      type: "input_text",
      text: `Review this validated CV evidence document. Treat its limitations as binding.\n\n${JSON.stringify(evidence)}`,
    },
  ];
  for (const frame of evidence.evidence_frames.slice(0, 12)) {
    if (frame.image_url.startsWith("https://")) {
      content.push({ type: "input_image", image_url: frame.image_url, detail: "high" });
    }
  }
  return content;
}

function extractOutputText(body: OpenAIResponseBody): string | null {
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

export async function createGroundedReview(
  evidence: CvEvidence,
  sessionId: string,
): Promise<{ review: Review; model: string; response_id?: string }> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new GroundedReviewError(
      "The OpenAI review service is not configured yet.",
      "openai_not_configured",
      false,
    );
  }

  const model = process.env.OPENAI_REVIEW_MODEL?.trim() || "gpt-5.6-terra";
  const reasoning = process.env.OPENAI_REVIEW_REASONING === "medium" ? "medium" : "low";
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        reasoning: { effort: reasoning },
        instructions: SYSTEM_INSTRUCTIONS,
        input: [{ role: "user", content: evidenceContent(evidence) }],
        text: {
          format: {
            type: "json_schema",
            name: "sendsei_review",
            strict: true,
            schema: reviewOutputSchema,
          },
          verbosity: "low",
        },
        safety_identifier: await safetyIdentifier(sessionId),
        store: false,
        max_output_tokens: 3000,
      }),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new GroundedReviewError("The review service could not be reached.", "review_failed", true);
  }

  const body = (await response.json()) as OpenAIResponseBody & { id?: string };
  if (!response.ok) {
    throw new GroundedReviewError(body.error?.message || "The review request failed.", "review_failed", response.status >= 500);
  }

  const text = extractOutputText(body);
  if (!text) throw new GroundedReviewError("The model returned no structured review.", "invalid_model_output", true);

  let review: Review;
  try {
    review = JSON.parse(text) as Review;
  } catch {
    throw new GroundedReviewError("The model review was not valid JSON.", "invalid_model_output", true);
  }
  const references = validateReviewReferences(evidence, review);
  if (!references.valid) {
    throw new GroundedReviewError(
      "The model review cited evidence that does not exist.",
      "invalid_model_output",
      false,
      references.errors,
    );
  }

  const bundleValidation = validateGroundedReviewOutput({
    contract_version: "0.1.0",
    job_id: "review-request",
    generated_at: new Date().toISOString(),
    evidence,
    review,
  });
  if (!bundleValidation.valid) {
    throw new GroundedReviewError(
      "The model review did not satisfy the grounded result contract.",
      "invalid_model_output",
      false,
      bundleValidation.errors,
    );
  }

  return { review, model, response_id: body.id };
}
