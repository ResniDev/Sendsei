import type { CvEvidence } from "@sendsei/contracts";
import { beginAnalysisReview, finishAnalysisReview } from "@/lib/access/analysis-access";
import { errorResponse, isRecord, jsonResponse, readJson } from "@/lib/analysis/http";
import { createGroundedReview, GroundedReviewError } from "@/lib/openai/grounded-review";
import { reviewRuntimeConfig } from "@/lib/openai/review-runtime-config";
import { validBearerToken } from "@/lib/security/internal-token";

function looksLikeEvidence(value: unknown): value is CvEvidence {
  if (!isRecord(value) || !["0.1.0", "0.2.0"].includes(String(value.contract_version))) return false;
  return isRecord(value.route) && isRecord(value.attempts) && Array.isArray(value.evidence_frames);
}

export async function POST(request: Request) {
  if (!validBearerToken(request.headers.get("authorization"), process.env.REVIEW_SERVICE_TOKEN?.trim())) {
    return errorResponse("not_found", "This endpoint does not exist.", 404);
  }

  let body: unknown;
  try {
    body = await readJson(request);
  } catch {
    return errorResponse("invalid_request", "Send evidence and a session ID as JSON.", 415);
  }

  if (!isRecord(body) || !looksLikeEvidence(body.evidence)) {
    return errorResponse("invalid_request", "A valid cv_evidence 0.1.0 or 0.2.0 document is required.", 400);
  }
  if (typeof body.job_id !== "string" || !/^[A-Za-z0-9_-]{6,128}$/.test(body.job_id)) {
    return errorResponse("invalid_request", "A valid analysis job ID is required.", 400);
  }

  let runtime;
  try {
    runtime = reviewRuntimeConfig();
  } catch {
    return errorResponse("review_not_configured", "The review provider configuration is invalid.", 503);
  }
  if (!runtime.apiKey) {
    return errorResponse("review_not_configured", `The ${runtime.provider} review service is not configured.`, 503);
  }

  let reviewUserId: string;
  try {
    const access = await beginAnalysisReview(body.job_id);
    if (!access) {
      return errorResponse("review_already_requested", "This analysis job cannot start another paid review.", 409);
    }
    reviewUserId = access.user_id;
  } catch {
    return errorResponse("persistence_unavailable", "The review attempt could not be secured.", 503, true);
  }

  try {
    const result = await createGroundedReview(body.evidence, reviewUserId);
    try {
      await finishAnalysisReview(body.job_id, {
        succeeded: true,
        provider: result.provider,
        model: result.model,
        responseId: result.response_id,
        usage: result.usage,
      });
    } catch {
      return errorResponse("persistence_unavailable", "The completed review could not be recorded.", 503, true);
    }
    return jsonResponse(result);
  } catch (error) {
    try {
      await finishAnalysisReview(body.job_id, {
        succeeded: false,
        provider: runtime.provider,
        model: runtime.model,
        errorCode: error instanceof GroundedReviewError ? error.code : "review_failed",
      });
    } catch {
      return errorResponse("persistence_unavailable", "The failed review attempt could not be recorded.", 503, true);
    }
    if (error instanceof GroundedReviewError) {
      const status = error.code === "review_not_configured" ? 503 : error.code === "invalid_model_output" ? 422 : 502;
      return errorResponse(error.code, error.message, status, error.retryable, error.details);
    }
    return errorResponse("review_failed", "The review could not be completed.", 500, true);
  }
}
