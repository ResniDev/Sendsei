"use client";

import type { CvEvidence, GroundedReviewOutput, Review } from "@sendsei/contracts";
import { validateGroundedReviewOutput } from "@sendsei/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ReviewExperience, type ReviewStatus } from "./review-experience";
import styles from "./job-review-loader.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; evidence: CvEvidence; review: Review; reviewStatus: ReviewStatus | null }
  | { status: "error"; message: string };

/** Sits alongside the contract payload; the worker reports whether the
 *  grounded reviewer actually answered, so the UI can say when it did not. */
function readReviewStatus(value: unknown): ReviewStatus | null {
  if (!value || typeof value !== "object") return null;
  const raw = (value as Record<string, unknown>).review_status;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  return {
    source: typeof record.source === "string" ? record.source : undefined,
    error: typeof record.error === "string" ? record.error : null,
    model: typeof record.model === "string" ? record.model : null,
  };
}

function unwrapOutput(value: unknown): GroundedReviewOutput | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const candidate = record.grounded_review && typeof record.grounded_review === "object"
    ? record.grounded_review
    : record.result && typeof record.result === "object"
      ? record.result
      : record;
  return candidate as unknown as GroundedReviewOutput;
}

export function JobReviewLoader({ jobId }: { jobId: string }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/analysis/jobs/${encodeURIComponent(jobId)}/result`, {
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("The completed review could not be loaded.");
        const payload = await response.json();
        const output = unwrapOutput(payload);
        if (!output) throw new Error("The analysis result is empty.");
        const validation = validateGroundedReviewOutput(output);
        if (!validation.valid) throw new Error("The analysis result failed evidence validation and was not shown.");
        setState({
          status: "ready",
          evidence: output.evidence,
          review: output.review,
          reviewStatus: readReviewStatus(payload),
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: error instanceof Error ? error.message : "The review could not be loaded." });
      }
    })();
    return () => controller.abort();
  }, [jobId]);

  if (state.status === "ready") {
    return (
      <ReviewExperience
        evidence={state.evidence}
        review={state.review}
        jobId={jobId}
        source="job"
        reviewStatus={state.reviewStatus}
      />
    );
  }
  return (
    <section className={styles.stateCard} aria-live="polite">
      {state.status === "loading" ? (
        <>
          <span className={styles.pulse} aria-hidden="true" />
          <p>Validating evidence and opening your review…</p>
        </>
      ) : (
        <>
          <p>{state.message}</p>
          <div><button type="button" onClick={() => window.location.reload()}>Try again</button><Link href="/analyze">Start a new analysis</Link></div>
        </>
      )}
    </section>
  );
}

