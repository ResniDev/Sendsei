import { errorResponse } from "@/lib/analysis/http";
import { authorizeAnalysisJob } from "@/lib/access/api-authorization";
import { isSafeJobId } from "@/lib/analysis/job-validation";
import { forwardMediaToPipeline } from "@/lib/analysis/pipeline-client";

export async function GET(
  _request: Request,
  context: { params: Promise<{ jobId: string; frameId: string }> },
) {
  const { jobId, frameId } = await context.params;
  if (!isSafeJobId(jobId) || !/^[FR]-\d{4,8}$/.test(frameId)) {
    return errorResponse("invalid_request", "Invalid evidence frame path.", 400);
  }
  const authorization = await authorizeAnalysisJob(jobId);
  if (authorization instanceof Response) return authorization;
  return forwardMediaToPipeline(
    `/v1/analysis/jobs/${encodeURIComponent(jobId)}/frames/${encodeURIComponent(frameId)}`,
    null,
  );
}
