import type { Metadata } from "next";
import evidenceJson from "@sendsei/fixtures/sample/cv_evidence.json";
import reviewJson from "@sendsei/fixtures/sample/review.json";
import type { CvEvidence, Review } from "@sendsei/contracts";
import { validateReviewReferences } from "@sendsei/contracts";
import { AppHeader } from "../components/AppHeader";
import { ReviewExperience } from "./review-experience";

export const metadata: Metadata = { title: "Sample Game Review" };

export default function ReviewPage() {
  const evidence = evidenceJson as CvEvidence;
  const review = reviewJson as Review;
  const validation = validateReviewReferences(evidence, review);
  if (!validation.valid) throw new Error(`Fixture references are invalid: ${validation.errors.join(", ")}`);
  return <main className="review-page"><AppHeader compact /><ReviewExperience evidence={evidence} review={review} /></main>;
}
