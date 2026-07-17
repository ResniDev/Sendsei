import { errorResponse, readJson } from "@/lib/analysis/http";
import { validateCreateAnalysisJobInput } from "@/lib/analysis/job-validation";
import { forwardToPipeline } from "@/lib/analysis/pipeline-client";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJson(request);
  } catch {
    return errorResponse("invalid_request", "Send clip metadata as JSON.", 415);
  }

  const validation = validateCreateAnalysisJobInput(body);
  if (!validation.valid) {
    return errorResponse(
      "invalid_request",
      "The clip metadata is not ready for analysis.",
      400,
      false,
      validation.errors,
    );
  }

  return forwardToPipeline("/v1/analysis/jobs", "POST", validation.data);
}

