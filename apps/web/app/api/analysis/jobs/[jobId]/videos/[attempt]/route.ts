import { errorResponse } from "@/lib/analysis/http";
import { authorizeAnalysisJob } from "@/lib/access/api-authorization";
import { isSafeJobId } from "@/lib/analysis/job-validation";
import { forwardMediaToPipeline } from "@/lib/analysis/pipeline-client";

export async function GET(
  request: Request,
  context: { params: Promise<{ jobId: string; attempt: string }> },
) {
  const { jobId, attempt } = await context.params;
  if (!isSafeJobId(jobId) || !["failed", "reference"].includes(attempt)) {
    return errorResponse("invalid_request", "Invalid analysis media path.", 400);
  }
  const authorization = await authorizeAnalysisJob(jobId);
  if (authorization instanceof Response) return authorization;
  return forwardMediaToPipeline(
    `/v1/analysis/jobs/${encodeURIComponent(jobId)}/videos/${attempt}`,
    request.headers.get("range"),
  );
}
