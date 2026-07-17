import type { CvEvidence } from "@sendsei/contracts";
import { errorResponse, isRecord, jsonResponse, readJson } from "@/lib/analysis/http";
import { createGroundedReview, GroundedReviewError } from "@/lib/openai/grounded-review";

function looksLikeEvidence(value: unknown): value is CvEvidence {
  if (!isRecord(value) || value.contract_version !== "0.1.0") return false;
  return isRecord(value.route) && isRecord(value.attempts) && Array.isArray(value.evidence_frames);
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJson(request);
  } catch {
    return errorResponse("invalid_request", "Send evidence and a session ID as JSON.", 415);
  }

  if (!isRecord(body) || !looksLikeEvidence(body.evidence)) {
    return errorResponse("invalid_request", "A valid cv_evidence 0.1.0 document is required.", 400);
  }
  if (typeof body.session_id !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(body.session_id)) {
    return errorResponse("invalid_request", "A URL-safe session ID is required.", 400);
  }

  try {
    const result = await createGroundedReview(body.evidence, body.session_id);
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof GroundedReviewError) {
      const status = error.code === "openai_not_configured" ? 503 : error.code === "invalid_model_output" ? 422 : 502;
      return errorResponse(error.code, error.message, status, error.retryable, error.details);
    }
    return errorResponse("review_failed", "The review could not be completed.", 500, true);
  }
}

