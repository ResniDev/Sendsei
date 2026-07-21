"use client";

import type { CvEvidence, GroundedReviewOutput, Review } from "@sendsei/contracts";
import { validateGroundedReviewOutput } from "@sendsei/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ReviewExperience } from "./review-experience";
import styles from "./job-review-loader.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; evidence: CvEvidence; review: Review; reviewMeta?: ReviewMeta }
  | { status: "error"; message: string };

interface ReviewMeta {
  provider?: string;
  model?: string;
  usage?: { inputTokens?: number; outputTokens?: number; reasoningTokens?: number };
}

type ReviewBundle = GroundedReviewOutput & ReviewMeta;

function unwrapOutput(value: unknown): ReviewBundle | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const candidate = record.grounded_review && typeof record.grounded_review === "object"
    ? record.grounded_review
    : record.result && typeof record.result === "object"
      ? record.result
      : record;
  return candidate as unknown as ReviewBundle;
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
        const output = unwrapOutput(await response.json());
        if (!output) throw new Error("The analysis result is empty.");
        const validation = validateGroundedReviewOutput(output);
        if (!validation.valid) throw new Error("The analysis result failed evidence validation and was not shown.");
        setState({
          status: "ready",
          evidence: output.evidence,
          review: output.review,
          reviewMeta: { provider: output.provider, model: output.model, usage: output.usage },
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: error instanceof Error ? error.message : "The review could not be loaded." });
      }
    })();
    return () => controller.abort();
  }, [jobId]);

  if (state.status === "ready") return <ReviewExperience evidence={state.evidence} review={state.review} reviewMeta={state.reviewMeta} />;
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

