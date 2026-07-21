import type { Metadata } from "next";
import sampleEvidence from "@sendsei/fixtures/sample/cv_evidence.json";
import sampleReview from "@sendsei/fixtures/sample/review.json";
import demoEvidence from "@sendsei/fixtures/demo/cv_evidence.json";
import demoReview from "@sendsei/fixtures/demo/review.json";
import type { CvEvidence, Review } from "@sendsei/contracts";
import { validateReviewReferences } from "@sendsei/contracts";
import { AppHeader } from "../components/AppHeader";
import { requirePageUser } from "@/lib/auth/session";
import { JobReviewLoader } from "./job-review-loader";
import { ReviewExperience } from "./review-experience";

export const metadata: Metadata = { title: "Game Review" };

/**
 * Without a job id this is the demo a judge lands on, so it must work with no
 * worker, no storage and no model call.
 *
 * It prefers the baked demo — a cached run of the real pipeline, media included
 * (`services/cv/scripts/bake_demo.py`) — and falls back to the hand-authored
 * fixture only if the demo has not been baked. The two are labelled differently
 * on purpose: one is measured, the other is invented.
 */
function staticReview(): { evidence: CvEvidence; review: Review; source: "demo" | "sample" } {
  const demo = demoEvidence as unknown as CvEvidence;
  const hasBakedDemo = Boolean(demo?.attempts?.failed?.phases?.length);
  return hasBakedDemo
    ? { evidence: demo, review: demoReview as unknown as Review, source: "demo" }
    : {
        evidence: sampleEvidence as unknown as CvEvidence,
        review: sampleReview as unknown as Review,
        source: "sample",
      };
}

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

  const { evidence, review, source } = staticReview();
  const validation = validateReviewReferences(evidence, review);
  if (!validation.valid) {
    throw new Error(`${source} references are invalid: ${validation.errors.join(", ")}`);
  }
  return (
    <main className="review-page">
      <AppHeader compact />
      <ReviewExperience evidence={evidence} review={review} source={source} />
    </main>
  );
}
