import { errorResponse, readJson } from "@/lib/analysis/http";
import { authorizeAnalysisJob } from "@/lib/access/api-authorization";
import { isSafeJobId, validateCompleteUploadsInput } from "@/lib/analysis/job-validation";
import { forwardToPipeline } from "@/lib/analysis/pipeline-client";

export async function POST(
  request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  const { jobId } = await context.params;
  if (!isSafeJobId(jobId)) return errorResponse("invalid_request", "Invalid analysis job ID.", 400);
  const authorization = await authorizeAnalysisJob(jobId);
  if (authorization instanceof Response) return authorization;

  let body: unknown;
  try {
    body = await readJson(request);
  } catch {
    return errorResponse("invalid_request", "Send upload completion metadata as JSON.", 415);
  }
  const validation = validateCompleteUploadsInput(body);
  if (validation.valid === false) {
    return errorResponse("invalid_request", "Upload completion metadata is invalid.", 400, false, validation.errors);
  }

  return forwardToPipeline(
    `/v1/analysis/jobs/${encodeURIComponent(jobId)}/uploads-complete`,
    "POST",
    validation.data,
  );
}
