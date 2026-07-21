import { errorResponse, readJson } from "@/lib/analysis/http";
import {
  attachAnalysisJob,
  releaseAnalysisAccess,
  reserveAnalysisAccess,
} from "@/lib/access/analysis-access";
import { requireApiUser } from "@/lib/auth/session";
import { validateCreateAnalysisJobInput } from "@/lib/analysis/job-validation";
import { forwardToPipeline } from "@/lib/analysis/pipeline-client";

export async function POST(request: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;

  let body: unknown;
  try {
    body = await readJson(request);
  } catch {
    return errorResponse("invalid_request", "Send clip metadata as JSON.", 415);
  }

  const validation = validateCreateAnalysisJobInput(body);
  if (validation.valid === false) {
    return errorResponse(
      "invalid_request",
      "The clip metadata is not ready for analysis.",
      400,
      false,
      validation.errors,
    );
  }

  let reservation;
  try {
    reservation = await reserveAnalysisAccess(user.id, validation.data.client_request_id);
  } catch {
    return errorResponse("persistence_unavailable", "The analysis quota could not be reserved.", 503, true);
  }
  if (!reservation) {
    const now = new Date();
    const nextUtcDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return Response.json(
      { error: { code: "daily_quota_exceeded", message: "You have used today's three AI reviews. Try again after 00:00 UTC.", retryable: true } },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(Math.max(1, Math.ceil((nextUtcDay - now.getTime()) / 1000))) } },
    );
  }

  const upstream = await forwardToPipeline("/v1/analysis/jobs", "POST", validation.data);
  if (!upstream.ok) {
    let code: string | undefined;
    try {
      const body = await upstream.clone().json() as { error?: { code?: string } };
      code = body.error?.code;
    } catch {
      // An explicit non-JSON upstream failure is still a definite response.
    }
    if (code !== "pipeline_unavailable") {
      try { await releaseAnalysisAccess(reservation); } catch { /* Expiry cleanup will recover it. */ }
    }
    return upstream;
  }

  let jobId: string | undefined;
  try {
    const body = await upstream.clone().json() as { job_id?: string };
    jobId = body.job_id;
  } catch {
    // Treat a malformed success as ambiguous and keep the short reservation.
  }
  if (!jobId || !/^[A-Za-z0-9_-]{6,128}$/.test(jobId)) {
    return errorResponse("pipeline_unavailable", "The analysis worker returned an invalid job record.", 502, true);
  }
  try {
    if (reservation.reservation_status === "active") {
      if (reservation.job_id !== jobId) throw new Error("idempotency_job_mismatch");
    } else {
      await attachAnalysisJob(reservation, jobId);
    }
  } catch {
    return errorResponse("persistence_unavailable", "The analysis job could not be secured to your account.", 503, true);
  }
  return upstream;
}
