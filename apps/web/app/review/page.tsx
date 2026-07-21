import type { Metadata } from "next";
import evidenceJson from "@sendsei/fixtures/sample/cv_evidence.json";
import reviewJson from "@sendsei/fixtures/sample/review.json";
import type { CvEvidence, Review } from "@sendsei/contracts";
import { validateReviewReferences } from "@sendsei/contracts";
import { AppHeader } from "../components/AppHeader";
import { JobReviewLoader } from "./job-review-loader";
import { ReviewExperience } from "./review-experience";

export const metadata: Metadata = { title: "Sample Game Review" };

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ job_id?: string }>;
}) {
  const { job_id: jobId } = await searchParams;
  if (jobId) {
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(jobId)) throw new Error("Invalid analysis job ID.");
    return <main className="review-page"><AppHeader compact /><JobReviewLoader jobId={jobId} /></main>;
  }
  const evidence = evidenceJson as unknown as CvEvidence;
  const review = reviewJson as unknown as Review;
  const validation = validateReviewReferences(evidence, review);
  if (!validation.valid) throw new Error(`Fixture references are invalid: ${validation.errors.join(", ")}`);
  return <main className="review-page"><AppHeader compact /><ReviewExperience evidence={evidence} review={review} /></main>;
}
