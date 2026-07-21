import { errorResponse } from "@/lib/analysis/http";
import { requireApiUser, type AuthenticatedUser } from "@/lib/auth/session";
import { userOwnsAnalysisJob } from "./analysis-access";

export async function authorizeAnalysisJob(jobId: string): Promise<AuthenticatedUser | Response> {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  try {
    if (await userOwnsAnalysisJob(user.id, jobId)) return user;
    return errorResponse("not_found", "This analysis job does not exist.", 404);
  } catch {
    return errorResponse("persistence_unavailable", "Analysis access could not be verified.", 503, true);
  }
}
