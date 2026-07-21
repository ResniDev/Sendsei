import { errorResponse } from "@/lib/analysis/http";
import { isSafeJobId } from "@/lib/analysis/job-validation";
import { forwardMediaToPipeline } from "@/lib/analysis/pipeline-client";

// Only the two artefact kinds the review screen renders. An allowlist rather
// than a traversal check, so a new worker endpoint can never become reachable
// through here by accident.
const ALLOWED = /^(videos\/(failed|reference)\.mp4|frames\/[A-Za-z0-9_-]+\.png)$/;

export async function GET(
  request: Request,
  context: { params: Promise<{ jobId: string; path: string[] }> },
) {
  const { jobId, path } = await context.params;
  if (!isSafeJobId(jobId)) {
    return errorResponse("invalid_request", "Invalid analysis job ID.", 400);
  }

  const suffix = path.join("/");
  if (!ALLOWED.test(suffix)) {
    return errorResponse("invalid_request", "Unknown media path.", 404);
  }

  return forwardMediaToPipeline(
    `/v1/analysis/jobs/${encodeURIComponent(jobId)}/${suffix}`,
    request.headers.get("range"),
  );
}
