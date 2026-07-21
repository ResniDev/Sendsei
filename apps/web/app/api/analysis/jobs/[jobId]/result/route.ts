import { errorResponse } from "@/lib/analysis/http";
import { authorizeAnalysisJob } from "@/lib/access/api-authorization";
import { isSafeJobId } from "@/lib/analysis/job-validation";
import { forwardToPipeline } from "@/lib/analysis/pipeline-client";

export async function GET(
  _request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  const { jobId } = await context.params;
  if (!isSafeJobId(jobId)) return errorResponse("invalid_request", "Invalid analysis job ID.", 400);
  const authorization = await authorizeAnalysisJob(jobId);
  if (authorization instanceof Response) return authorization;
  return forwardToPipeline(`/v1/analysis/jobs/${encodeURIComponent(jobId)}/result`, "GET");
}
