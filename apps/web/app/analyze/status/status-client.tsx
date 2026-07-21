"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./status.module.css";

type ViewState = "working" | "paused" | "insufficient" | "failed" | "invalid";

type JobShape = {
  state?: string;
  status?: string;
  progress?: { stage?: string; percent?: number; message?: string };
  error?: { code?: string; message?: string; retryable?: boolean };
};

const STAGES: Record<string, { percent: number; title: string; detail: string }> = {
  queued: { percent: 8, title: "Your clips are in line", detail: "The analysis worker will pick them up shortly." },
  uploading: { percent: 14, title: "Checking both uploads", detail: "Making sure the two clips arrived intact." },
  waiting_for_uploads: { percent: 14, title: "Checking both uploads", detail: "Making sure the two clips arrived intact." },
  validating_capture: { percent: 23, title: "Checking video quality", detail: "Looking for a stable angle and visible hands, feet, and holds." },
  extracting_frames: { percent: 34, title: "Reading the movement", detail: "Breaking both attempts into comparable moments." },
  detecting_pose: { percent: 47, title: "Finding body position", detail: "Tracking visible joints without guessing through occlusion." },
  tracking_holds: { percent: 58, title: "Mapping the route", detail: "Connecting hands and feet to visible route holds." },
  segmenting_moves: { percent: 69, title: "Matching the moves", detail: "Aligning the setup, pull, transition, and finish." },
  comparing_attempts: { percent: 82, title: "Finding the first difference", detail: "Comparing the failed attempt with the reference send." },
  reviewing: { percent: 91, title: "Grounding your cue", detail: "Checking that the coaching cue is supported by visible evidence." },
  grounding_review: { percent: 91, title: "Grounding your cue", detail: "Checking that the coaching cue is supported by visible evidence." },
};

function unwrapJob(value: unknown): JobShape | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const candidate = record.job && typeof record.job === "object" ? record.job : record;
  return candidate as JobShape;
}

function jobStage(job: JobShape) {
  return job.progress?.stage || job.state || job.status || "queued";
}

function safePercent(job: JobShape, fallback: number) {
  const value = job.progress?.percent;
  return typeof value === "number" && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : fallback;
}

export function AnalysisStatus({ jobId }: { jobId: string }) {
  const validJobId = /^[A-Za-z0-9_-]{6,128}$/.test(jobId);
  const [view, setView] = useState<ViewState>(validJobId ? "working" : "invalid");
  const [stage, setStage] = useState("queued");
  const [percent, setPercent] = useState(8);
  const [message, setMessage] = useState("");
  const [networkIssue, setNetworkIssue] = useState(false);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const terminalRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);

  const poll = useCallback(async () => {
    if (!validJobId || terminalRef.current || document.visibilityState === "hidden") return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch(`/api/analysis/jobs/${encodeURIComponent(jobId)}`, {
        headers: { accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 404) {
          terminalRef.current = true;
          setView("failed");
          setMessage("This analysis job could not be found. Start a new comparison from the clips on your phone.");
          return;
        }
        throw new Error("status unavailable");
      }

      const job = unwrapJob(await response.json());
      if (!job) throw new Error("invalid status");
      setNetworkIssue(false);
      const state = (job.state || job.status || "").toLowerCase();
      const currentStage = jobStage(job).toLowerCase();

      if (state === "succeeded" || state === "complete" || currentStage === "complete") {
        terminalRef.current = true;
        sessionStorage.setItem("sendsei:last-complete-job", jobId);
        window.location.replace(`/review?job_id=${encodeURIComponent(jobId)}`);
        return;
      }

      if (state === "insufficient_evidence" || currentStage === "insufficient_evidence") {
        terminalRef.current = true;
        setView("insufficient");
        setMessage(job.error?.message || job.progress?.message || "The clips do not show enough reliable detail for an honest comparison.");
        return;
      }

      if (state === "failed") {
        terminalRef.current = true;
        if (job.error?.code === "capture_quality_too_low") {
          setView("insufficient");
          setMessage(job.error.message || "The clips do not show enough reliable detail for an honest comparison.");
        } else if (job.error?.code === "review_failed") {
          // The measurements succeeded; only the coaching step did not. Say so
          // rather than surfacing the reviewer's raw diagnostic text.
          setView("failed");
          setMessage(
            "Your clips were measured successfully, but the coaching review could not be generated. Nothing about the movement analysis failed.",
          );
        } else {
          setView("failed");
          setMessage(job.error?.message || "The analysis stopped before a review could be produced.");
        }
        return;
      }

      const fallback = STAGES[currentStage] ?? STAGES[state] ?? STAGES.queued;
      setStage(currentStage);
      setPercent(safePercent(job, fallback.percent));
      setMessage(job.progress?.message || "");
      setView("working");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setNetworkIssue(true);
    }
  }, [jobId, validJobId]);

  useEffect(() => {
    if (!validJobId) return;
    const startPolling = () => {
      clearTimer();
      void poll();
      timerRef.current = window.setInterval(() => void poll(), 2500);
    };
    startPolling();
    const reconcileVisibility = () => {
      if (document.visibilityState === "hidden") {
        clearTimer();
        abortRef.current?.abort();
        setView((current) => current === "working" ? "paused" : current);
      } else {
        setView((current) => current === "paused" ? "working" : current);
        startPolling();
      }
    };
    document.addEventListener("visibilitychange", reconcileVisibility);
    return () => {
      document.removeEventListener("visibilitychange", reconcileVisibility);
      clearTimer();
      abortRef.current?.abort();
    };
  }, [clearTimer, poll, validJobId]);

  const stageCopy = STAGES[stage] ?? STAGES.queued;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/" aria-label="Sendsei home"><span>S</span> Sendsei</Link>
        <span className={styles.jobLabel}>Analysis in progress</span>
      </header>

      <section className={styles.card} aria-live="polite">
        {view === "invalid" && (
          <>
            <p className={styles.eyebrow}>Missing analysis</p>
            <h1>This job link is incomplete.</h1>
            <p className={styles.lede}>Start from your two clips so Sendsei can create a valid comparison.</p>
            <Link className={styles.primaryAction} href="/analyze">Choose clips</Link>
          </>
        )}

        {(view === "working" || view === "paused") && (
          <>
            <p className={styles.eyebrow}>{view === "paused" ? "Paused on this screen" : "Evidence-first analysis"}</p>
            <h1>{view === "paused" ? "Analysis continues safely." : stageCopy.title}</h1>
            <p className={styles.lede}>{view === "paused" ? "We stopped checking while this page was in the background. Progress will reconcile when you return." : message || stageCopy.detail}</p>
            <div className={styles.progressTrack} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-label="Analysis progress">
              <span style={{ width: `${percent}%` }} />
            </div>
            <div className={styles.progressMeta}><strong>{Math.round(percent)}%</strong><span>{networkIssue ? "Connection interrupted - retrying" : "You can keep this page open on your phone"}</span></div>
            <ol className={styles.steps}>
              <li data-active={percent < 35}>Validate clips</li>
              <li data-active={percent >= 35 && percent < 78}>Read movement</li>
              <li data-active={percent >= 78}>Ground the cue</li>
            </ol>
          </>
        )}

        {view === "insufficient" && (
          <>
            <p className={styles.eyebrow}>Not enough visible evidence</p>
            <h1>We will not guess.</h1>
            <p className={styles.lede}>{message}</p>
            <div className={styles.honestyNote}><strong>Try again with:</strong><span>the full climber and route in frame, one fixed angle, and brighter light.</span></div>
            <Link className={styles.primaryAction} href="/analyze">Choose clearer clips</Link>
          </>
        )}

        {view === "failed" && (
          <>
            <p className={styles.eyebrow}>Analysis stopped</p>
            <h1>Your review was not created.</h1>
            <p className={styles.lede}>{message}</p>
            <div className={styles.actionRow}>
              <button className={styles.primaryAction} type="button" onClick={() => { terminalRef.current = false; setView("working"); setNetworkIssue(false); void poll(); }}>Check again</button>
              <Link className={styles.secondaryAction} href="/analyze">Start over</Link>
            </div>
          </>
        )}
      </section>

      <p className={styles.footnote}>The review opens only after evidence and coaching output are complete.</p>
    </main>
  );
}
