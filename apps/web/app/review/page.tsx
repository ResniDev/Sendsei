import type { Metadata } from "next";
import liveAnalysisJson from "@sendsei/fixtures/sample/live-analysis.json";
import type { GroundedReviewOutput } from "@sendsei/contracts";
import { validateGroundedReviewOutput } from "@sendsei/contracts";
import { AppHeader } from "../components/AppHeader";
import { requirePageUser } from "@/lib/auth/session";
import { JobReviewLoader } from "./job-review-loader";
import { ReviewExperience } from "./review-experience";

export const metadata: Metadata = { title: "AI Game Review" };
export const dynamic = "force-dynamic";

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ job_id?: string }>;
}) {
  const { job_id: jobId } = await searchParams;
  if (jobId) {
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(jobId)) throw new Error("Invalid analysis job ID.");
    await requirePageUser(`/review?job_id=${encodeURIComponent(jobId)}`);
    return <main className="review-page"><AppHeader compact /><JobReviewLoader jobId={jobId} /></main>;
  }
  const analysis = liveAnalysisJson as unknown as GroundedReviewOutput & {
    provider?: string;
    model?: string;
    usage?: { inputTokens?: number; outputTokens?: number; reasoningTokens?: number };
  };
  const validation = validateGroundedReviewOutput(analysis);
  if (!validation.valid) throw new Error(`Demo analysis is invalid: ${validation.errors.join(", ")}`);
  const frameUrls = Object.fromEntries(
    analysis.evidence.evidence_frames.map((frame) => [frame.frame_id, `/demo/frames/${frame.frame_id}.webp`]),
  );
  return (
    <main className="review-page">
      <AppHeader compact />
      <ReviewExperience
        evidence={analysis.evidence}
        review={analysis.review}
        reviewMeta={{ provider: analysis.provider, model: analysis.model, usage: analysis.usage }}
        mediaOverrides={{
          routeName: "Access the Inaccessible · Live CV Review",
          videos: { failed: "/demo/long-analysis.mp4" },
          frames: frameUrls,
        }}
      />
    </main>
  );
}
