import type {
  AnalysisAttemptInput,
  AttemptKind,
  CompletedVideoEvidence,
  CvEvidence,
  EvidenceQuality,
  GroundedReviewOutput,
  Metric,
  Phase,
  Review,
} from "../../../../packages/contracts/src/analysis.ts";
import { validateGroundedReviewOutput } from "../../../../packages/contracts/src/analysis.ts";

type CompletedAttempt = AnalysisAttemptInput & { client_motion: CompletedVideoEvidence };

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function average(values: number[]): number {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

function rounded(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function metric(id: string, label: string, value: number, unit: Metric["unit"], description: string): Metric {
  return { id, label, value, unit, description };
}

function evidenceQuality(attempt: CompletedAttempt): EvidenceQuality {
  const quality = attempt.client_quality;
  if (attempt.client_motion.sampleCount < 12 || quality?.rating === "poor") return "low";
  return "medium";
}

function attemptFacts(attempt: CompletedAttempt) {
  const motion = attempt.client_motion;
  const movement = motion.phases.filter((phase) => phase.kind === "movement");
  const firstMovement = movement[0]?.startMs ?? Math.round(motion.durationMs * 0.25);
  const lastMovement = movement.at(-1)?.endMs ?? Math.round(motion.durationMs * 0.75);
  const mainStart = clamp(firstMovement, 1, Math.max(1, motion.durationMs - 2));
  const mainEnd = clamp(lastMovement, mainStart + 1, Math.max(mainStart + 1, motion.durationMs - 1));
  const meanMotion = rounded(average(
    motion.motionTimeline
      .map((point) => point.energy)
      .filter((energy): energy is number => energy !== null),
  ));
  const longestStallMs = motion.keyMoments.longestStall
    ? motion.keyMoments.longestStall.endMs - motion.keyMoments.longestStall.startMs
    : 0;
  return {
    durationMs: motion.durationMs,
    mainStart,
    mainEnd,
    activeWindowMs: mainEnd - mainStart,
    meanMotion,
    longestStallMs,
    peakMotionMs: clamp(motion.keyMoments.peakMotionMs ?? Math.round((mainStart + mainEnd) / 2), mainStart, mainEnd),
  };
}

function attemptPhases(kind: AttemptKind, attempt: CompletedAttempt): Phase[] {
  const facts = attemptFacts(attempt);
  const quality = evidenceQuality(attempt);
  const prefix = kind === "failed" ? "F" : "R";
  const limitations = quality === "low"
    ? ["Phone sampling was limited; timing signals may be coarse."]
    : [];
  return [
    {
      phase_id: "P1",
      label: "Setup window",
      start_ms: 0,
      end_ms: facts.mainStart,
      contacts: [],
      landmarks: [],
      metrics: [metric(`${prefix}-SETUP`, "Setup window", facts.mainStart, "ms", "Time before the first sustained pixel-motion window.")],
      evidence_quality: quality,
      low_quality_reasons: limitations,
    },
    {
      phase_id: "P2",
      label: "Main movement window",
      start_ms: facts.mainStart,
      end_ms: facts.mainEnd,
      contacts: [],
      landmarks: [],
      metrics: [
        metric(`${prefix}-ACTIVE`, "Visible movement window", facts.activeWindowMs, "ms", "Duration from the first to the last sustained pixel-motion window."),
        metric(`${prefix}-ENERGY`, "Mean pixel motion", facts.meanMotion, "normalized", "Exposure-compensated frame-change energy; this is not body speed."),
      ],
      evidence_quality: quality,
      low_quality_reasons: limitations,
    },
    {
      phase_id: "P3",
      label: "Settle / finish window",
      start_ms: facts.mainEnd,
      end_ms: facts.durationMs,
      contacts: [],
      landmarks: [],
      metrics: [metric(`${prefix}-STALL`, "Longest still window", facts.longestStallMs, "ms", "Longest sampled interval classified as low pixel motion.")],
      evidence_quality: quality,
      low_quality_reasons: limitations,
    },
  ];
}

function cueFor(failed: ReturnType<typeof attemptFacts>, reference: ReturnType<typeof attemptFacts>) {
  if (failed.longestStallMs > reference.longestStallMs + 500) {
    return {
      cue: "Keep the next move ready before the longest pause.",
      drill: "Replay the longest still window, then rehearse that transition three times without adding an extra pause.",
    };
  }
  if (failed.activeWindowMs > reference.activeWindowMs * 1.15) {
    return {
      cue: "Carry a steadier rhythm through the main movement window.",
      drill: "Count the reference rhythm aloud, then repeat the same section three times at that cadence.",
    };
  }
  if (failed.activeWindowMs < reference.activeWindowMs * 0.85) {
    return {
      cue: "Give each transition a little more time before the next move.",
      drill: "Repeat the sequence with a short one-count at each stable position and compare the new timing.",
    };
  }
  return {
    cue: "Match the reference rhythm through the main movement window.",
    drill: "Replay both clips at the highlighted moment, count the cadence, and record one more attempt using that rhythm.",
  };
}

export function createMotionGroundedReview(
  jobId: string,
  attempts: Record<AttemptKind, CompletedAttempt>,
  origin: string,
  generatedAt = new Date().toISOString(),
): GroundedReviewOutput {
  const failed = attemptFacts(attempts.failed);
  const reference = attemptFacts(attempts.reference);
  const failedPhases = attemptPhases("failed", attempts.failed);
  const referencePhases = attemptPhases("reference", attempts.reference);
  const quality: EvidenceQuality = evidenceQuality(attempts.failed) === "medium"
    && evidenceQuality(attempts.reference) === "medium" ? "medium" : "low";
  const movementDifference = failed.activeWindowMs - reference.activeWindowMs;
  const differenceMs = Math.abs(movementDifference);
  const comparison = movementDifference === 0
    ? "the same length as the reference window"
    : `${differenceMs} ms ${movementDifference > 0 ? "longer than" : "shorter than"} the reference window`;
  const cue = cueFor(failed, reference);
  const mediaUrl = (kind: AttemptKind) => `${origin}/api/analysis/jobs/${encodeURIComponent(jobId)}/videos/${kind}`;

  const evidence: CvEvidence = {
    contract_version: "0.1.0",
    pipeline_version: "phone-motion-v1",
    route: { id: `phone-comparison-${jobId}`, name: "Phone motion comparison", holds: [] },
    attempts: {
      failed: { video_url: mediaUrl("failed"), duration_ms: failed.durationMs, phases: failedPhases },
      reference: { video_url: mediaUrl("reference"), duration_ms: reference.durationMs, phases: referencePhases },
    },
    divergence_candidates: [{
      id: "D-PHONE-MOTION-1",
      phase_id: "P2",
      failed_metric_ids: ["F-ACTIVE", "F-ENERGY"],
      reference_metric_ids: ["R-ACTIVE", "R-ENERGY"],
      reason: `The visible movement window is ${comparison}.`,
      evidence_quality: quality,
    }],
    evidence_frames: [
      { frame_id: "F-MOTION-PEAK", attempt: "failed", phase_id: "P2", time_ms: failed.peakMotionMs, image_url: "", caption: "Highest sampled pixel-motion moment in the failed attempt.", visible_landmarks: [] },
      { frame_id: "R-MOTION-PEAK", attempt: "reference", phase_id: "P2", time_ms: reference.peakMotionMs, image_url: "", caption: "Highest sampled pixel-motion moment in the reference attempt.", visible_landmarks: [] },
    ],
    limitations: [
      "This first working analyzer measures exposure-compensated pixel motion, timing, brightness, and sharpness on the phone.",
      "It does not yet identify body joints, holds, technique, force, depth, fatigue, or the cause of a fall.",
      "Camera movement can look like climber movement, so use one fixed angle for both clips.",
    ],
  };

  const review: Review = {
    contract_version: "0.1.0",
    summary: `The failed attempt's main visible movement window was ${comparison}.`,
    first_divergence: {
      phase_id: "P2",
      failed_frame_id: "F-MOTION-PEAK",
      reference_frame_id: "R-MOTION-PEAK",
      observation: `Measured visible movement windows were ${failed.activeWindowMs} ms (failed) and ${reference.activeWindowMs} ms (reference); mean pixel-motion energy was ${failed.meanMotion} and ${reference.meanMotion}.`,
      inference: "The pacing differs on camera. That can guide a rhythm drill, but pixel motion alone cannot establish a technical or biomechanical cause.",
      evidence_quality: quality,
      metric_ids: ["F-ACTIVE", "F-ENERGY", "R-ACTIVE", "R-ENERGY"],
      alternative_explanations: ["The phone moved between or during clips.", "People or objects moved in the background.", "The attempts started or ended at different moments."],
    },
    timeline_marks: [
      { id: "T-SETUP", phase_id: "P1", at_ms: failed.mainStart, label: "Visible movement begins", category: "calculated", note: "First sustained frame-change window on the failed clip.", metric_ids: ["F-SETUP"] },
      { id: "T-PEAK", phase_id: "P2", at_ms: failed.peakMotionMs, label: "Highest sampled motion", category: "calculated", note: "Largest exposure-compensated pixel change in the failed clip.", metric_ids: ["F-ENERGY", "R-ENERGY"] },
      { id: "T-SETTLE", phase_id: "P3", at_ms: failed.mainEnd, label: "Movement window ends", category: "calculated", note: "Last sustained frame-change window on the failed clip.", metric_ids: ["F-ACTIVE", "R-ACTIVE"] },
    ],
    one_cue: cue.cue,
    drill: cue.drill,
    limitations: evidence.limitations,
  };

  const output: GroundedReviewOutput = {
    contract_version: "0.1.0",
    job_id: jobId,
    generated_at: generatedAt,
    evidence,
    review,
  };
  const validation = validateGroundedReviewOutput(output);
  if (!validation.valid) throw new Error(`motion_review_invalid: ${validation.errors.join("; ")}`);
  return output;
}
