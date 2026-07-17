import { errorResponse } from "@/lib/analysis/http";
import { isSafeJobId } from "@/lib/analysis/job-validation";
import { forwardToPipeline } from "@/lib/analysis/pipeline-client";

export async function GET(
  _request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  const { jobId } = await context.params;
  if (!isSafeJobId(jobId)) return errorResponse("invalid_request", "Invalid analysis job ID.", 400);
  return forwardToPipeline(`/v1/analysis/jobs/${encodeURIComponent(jobId)}/result`, "GET");
}

