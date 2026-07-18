import type {
  AnalysisAttemptInput,
  AttemptKind,
  CompletedVideoEvidence,
  GroundedReviewOutput,
  OnDevicePoseEvidence,
} from "../../../../packages/contracts/src/analysis.ts";
import type {
  CvEvidence,
  EvidenceQuality,
  LandmarkFrame,
  Metric,
  Phase,
  Review,
} from "../../../../packages/contracts/src/index.ts";
import { validateGroundedReviewOutput } from "../../../../packages/contracts/src/analysis.ts";
import {
  bodyCenters,
  jointAngleDegrees,
  reachAndSpan,
  stationaryEndpointContactZones,
  torsoLeanDegrees,
  type ContactZoneCandidate,
} from "./pose-biomechanics.ts";
import { poseLandmarkMap, type PoseEvidenceFrame } from "./pose-evidence.ts";
import {
  buildSharedHoldAnalysis,
  firstCandidateContactDivergence,
  LIMB_FOR_ENDPOINT,
  type CandidateContactDivergence,
  type SharedHoldAnalysis,
} from "./shared-hold-analysis.ts";

type CompletedAttempt = AnalysisAttemptInput & {
  client_motion: CompletedVideoEvidence;
  client_pose?: OnDevicePoseEvidence;
};

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));
const rounded = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
const average = (values: number[]) => values.length
  ? values.reduce((total, value) => total + value, 0) / values.length
  : 0;

function metric(id: string, label: string, value: number, unit: Metric["unit"], description: string): Metric {
  return { id, label, value: rounded(value), unit, description };
}

function completedPose(attempt: CompletedAttempt) {
  return attempt.client_pose?.status === "completed" ? attempt.client_pose : null;
}

function evidenceQuality(attempt: CompletedAttempt): EvidenceQuality {
  const pose = completedPose(attempt);
  if (!pose || pose.usable_frame_count < 8 || pose.coverage < 0.45) return "low";
  if (attempt.client_motion.sampleCount < 12 || attempt.client_quality?.rating === "poor") return "low";
  return "medium";
}

function attemptFacts(attempt: CompletedAttempt) {
  const motion = attempt.client_motion;
  const movement = motion.phases.filter((phase) => phase.kind === "movement");
  const firstMovement = movement[0]?.startMs ?? Math.round(motion.durationMs * 0.25);
  const lastMovement = movement.at(-1)?.endMs ?? Math.round(motion.durationMs * 0.75);
  const mainStart = clamp(firstMovement, 1, Math.max(1, motion.durationMs - 2));
  const mainEnd = clamp(lastMovement, mainStart + 1, Math.max(mainStart + 1, motion.durationMs - 1));
  const meanMotion = rounded(average(motion.motionTimeline
    .map((point) => point.energy)
    .filter((energy): energy is number => energy !== null)));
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

function poseFrames(attempt: CompletedAttempt, startMs: number, endMs: number): PoseEvidenceFrame[] {
  return completedPose(attempt)?.frames.filter((frame) => frame.time_ms >= startMs && frame.time_ms <= endMs) ?? [];
}

function landmarkFrame(frame: PoseEvidenceFrame): LandmarkFrame {
  const raw = poseLandmarkMap(frame);
  const points: LandmarkFrame["points"] = Object.fromEntries(
    Object.entries(raw).map(([name, point]) => [name, {
      x: point!.x,
      y: point!.y,
      visibility: point!.visibility,
    }]),
  );
  const midpoint = (left: keyof typeof raw, right: keyof typeof raw) => {
    const first = raw[left];
    const second = raw[right];
    return first && second ? {
      x: rounded((first.x + second.x) / 2),
      y: rounded((first.y + second.y) / 2),
      visibility: rounded(Math.min(first.visibility, second.visibility)),
    } : undefined;
  };
  if (raw.nose) points.head = points.nose;
  if (raw.left_wrist) points.left_hand = points.left_wrist;
  if (raw.right_wrist) points.right_hand = points.right_wrist;
  if (raw.left_foot_index ?? raw.left_ankle) points.left_foot = points.left_foot_index ?? points.left_ankle;
  if (raw.right_foot_index ?? raw.right_ankle) points.right_foot = points.right_foot_index ?? points.right_ankle;
  const hip = midpoint("left_hip", "right_hip");
  if (hip) points.hip = hip;
  return { time_ms: frame.time_ms, points };
}

type MetricSpec = { suffix: string; label: string; value: number; unit: Metric["unit"]; description: string };

function biomechanicsMetrics(frames: PoseEvidenceFrame[]): MetricSpec[] {
  const angles = {
    "LEFT-ELBOW": [] as number[],
    "RIGHT-ELBOW": [] as number[],
    "LEFT-KNEE": [] as number[],
    "RIGHT-KNEE": [] as number[],
  };
  const hipXs: number[] = [];
  const wristRatios: number[] = [];
  const torsoLeans: number[] = [];
  for (const frame of frames) {
    const points = poseLandmarkMap(frame);
    const leftElbow = jointAngleDegrees(points.left_shoulder, points.left_elbow, points.left_wrist);
    const rightElbow = jointAngleDegrees(points.right_shoulder, points.right_elbow, points.right_wrist);
    const leftKnee = jointAngleDegrees(points.left_hip, points.left_knee, points.left_ankle);
    const rightKnee = jointAngleDegrees(points.right_hip, points.right_knee, points.right_ankle);
    if (leftElbow !== null) angles["LEFT-ELBOW"].push(leftElbow);
    if (rightElbow !== null) angles["RIGHT-ELBOW"].push(rightElbow);
    if (leftKnee !== null) angles["LEFT-KNEE"].push(leftKnee);
    if (rightKnee !== null) angles["RIGHT-KNEE"].push(rightKnee);
    const hip = bodyCenters(points).hipCenter;
    if (hip) hipXs.push(hip.x);
    const ratio = reachAndSpan(points).wristSpanToTorso;
    if (ratio !== null) wristRatios.push(ratio);
    const torsoLean = torsoLeanDegrees(points);
    if (torsoLean !== null) torsoLeans.push(Math.abs(torsoLean));
  }
  const specs: MetricSpec[] = [];
  const angleLabels: Record<keyof typeof angles, string> = {
    "LEFT-ELBOW": "Mean left elbow angle",
    "RIGHT-ELBOW": "Mean right elbow angle",
    "LEFT-KNEE": "Mean left knee angle",
    "RIGHT-KNEE": "Mean right knee angle",
  };
  for (const [suffix, values] of Object.entries(angles) as [keyof typeof angles, number[]][]) {
    if (values.length >= 2) specs.push({
      suffix,
      label: angleLabels[suffix],
      value: average(values),
      unit: "degrees",
      description: "Mean visible 2D joint angle across sampled pose frames; it is not a 3D load or force measurement.",
    });
  }
  if (hipXs.length >= 2) specs.push({
    suffix: "HIP-TRAVEL",
    label: "Lateral hip travel",
    value: Math.max(...hipXs) - Math.min(...hipXs),
    unit: "normalized",
    description: "Horizontal image-plane range of the visible hip center, normalized to video width.",
  });
  if (wristRatios.length >= 2) specs.push({
    suffix: "WRIST-SPAN",
    label: "Wrist span / torso",
    value: average(wristRatios),
    unit: "ratio",
    description: "Visible wrist span divided by shoulder-to-hip distance in the 2D image.",
  });
  if (torsoLeans.length >= 2) specs.push({
    suffix: "TORSO-LEAN",
    label: "Mean torso lean",
    value: average(torsoLeans),
    unit: "degrees",
    description: "Mean absolute image-plane torso tilt from vertical; perspective can change this 2D measurement.",
  });
  return specs;
}

function contactsFor(
  zones: ContactZoneCandidate[],
  assignments: SharedHoldAnalysis["assignments"][AttemptKind],
  startMs: number,
  endMs: number,
): Phase["contacts"] {
  return zones.filter((zone) => zone.endMs >= startMs && zone.startMs <= endMs).map((zone) => ({
    limb: LIMB_FOR_ENDPOINT[zone.endpoint],
    hold_id: assignments.get(zone.zoneId)!,
    confidence: rounded(clamp(zone.meanVisibility * (zone.label === "candidate" ? 0.9 : 0.68), 0.35, 0.89)),
    status: zone.label,
  }));
}

function attemptPhases(
  kind: AttemptKind,
  attempt: CompletedAttempt,
  zones: ContactZoneCandidate[],
  assignments: SharedHoldAnalysis["assignments"][AttemptKind],
): Phase[] {
  const facts = attemptFacts(attempt);
  const quality = evidenceQuality(attempt);
  const prefix = kind === "failed" ? "F" : "R";
  const ranges = [
    { id: "P1", label: "Setup window", start: 0, end: facts.mainStart },
    { id: "P2", label: "Main movement window", start: facts.mainStart, end: facts.mainEnd },
    { id: "P3", label: "Settle / finish window", start: facts.mainEnd, end: facts.durationMs },
  ];
  return ranges.map((range) => {
    const frames = poseFrames(attempt, range.start, range.end);
    const baseMetrics = range.id === "P1"
      ? [metric(`${prefix}-SETUP`, "Setup window", facts.mainStart, "ms", "Time before the first sustained pixel-motion window.")]
      : range.id === "P2"
        ? [
            metric(`${prefix}-ACTIVE`, "Visible movement window", facts.activeWindowMs, "ms", "Duration from the first to the last sustained pixel-motion window."),
            metric(`${prefix}-ENERGY`, "Mean pixel motion", facts.meanMotion, "normalized", "Exposure-compensated frame-change energy; this is not body speed."),
          ]
        : [metric(`${prefix}-STALL`, "Longest still window", facts.longestStallMs, "ms", "Longest sampled interval classified as low pixel motion.")];
    const poseMetrics = biomechanicsMetrics(frames).map((spec) => metric(
      `${prefix}-${range.id}-${spec.suffix}`,
      spec.label,
      spec.value,
      spec.unit,
      spec.description,
    ));
    const lowQualityReasons = quality === "low"
      ? [completedPose(attempt) ? "Pose coverage or phone sampling was limited; biomechanics are coarse 2D observations." : "Pose evidence was unavailable; this phase uses motion timing only."]
      : [];
    return {
      phase_id: range.id,
      label: range.label,
      start_ms: range.start,
      end_ms: range.end,
      contacts: contactsFor(zones, assignments, range.start, range.end),
      landmarks: frames.map(landmarkFrame),
      metrics: [...baseMetrics, ...poseMetrics],
      evidence_quality: quality,
      low_quality_reasons: lowQualityReasons,
    };
  });
}

function cueFor(failed: ReturnType<typeof attemptFacts>, reference: ReturnType<typeof attemptFacts>) {
  if (failed.longestStallMs > reference.longestStallMs + 500) return {
    cue: "Keep the next move ready before the longest pause.",
    drill: "Replay the longest still window, then rehearse that transition three times without adding an extra pause.",
  };
  if (failed.activeWindowMs > reference.activeWindowMs * 1.15) return {
    cue: "Carry a steadier rhythm through the main movement window.",
    drill: "Count the reference rhythm aloud, then repeat the same section three times at that cadence.",
  };
  return {
    cue: "Match the reference body shape and rhythm through the highlighted window.",
    drill: "Replay both highlighted frames, choose one visible joint difference, then record three controlled repetitions from the same phone angle.",
  };
}

function eventDescription(event: CandidateContactDivergence["failed"]): string {
  return event
    ? `${event.limb.replace("_", " ")} near ${event.holdId}`
    : "no following stationary endpoint zone";
}

function candidateContactObservation(divergence: CandidateContactDivergence): string {
  return `After ${divergence.sharedPrefixLength} matching candidate contact${divergence.sharedPrefixLength === 1 ? "" : "s"}, the failed clip shows ${eventDescription(divergence.failed)} while the reference shows ${eventDescription(divergence.reference)}.`;
}

function contactCue(divergence: CandidateContactDivergence) {
  const limb = divergence.reference?.limb ?? divergence.failed?.limb;
  const readableLimb = limb?.replace("_", " ") ?? "highlighted limb";
  return {
    cue: `Rehearse the highlighted ${readableLimb} transition against the reference before linking the move.`,
    drill: "Pause both clips at the highlighted frames, verify the real wall contacts, then repeat that single transition three times from the same camera angle.",
  };
}

type PoseComparison = {
  failedMetric: Metric;
  referenceMetric: Metric;
  observation: string;
  reason: string;
};

function strongestPoseComparison(failedPhases: Phase[], referencePhases: Phase[]): PoseComparison | null {
  const failed = failedPhases.find((phase) => phase.phase_id === "P2")?.metrics ?? [];
  const reference = referencePhases.find((phase) => phase.phase_id === "P2")?.metrics ?? [];
  const normalization: Record<Metric["unit"], number> = { ms: 10_000, normalized: 1, degrees: 180, ratio: 3 };
  const candidates = failed.flatMap((failedMetric) => {
    const suffix = failedMetric.id.replace(/^F-/, "");
    if (suffix === "ACTIVE" || suffix === "ENERGY") return [];
    const referenceMetric = reference.find((item) => item.id === `R-${suffix}`);
    if (!referenceMetric || referenceMetric.unit !== failedMetric.unit) return [];
    return [{ failedMetric, referenceMetric, score: Math.abs(failedMetric.value - referenceMetric.value) / normalization[failedMetric.unit] }];
  }).sort((left, right) => right.score - left.score);
  const selected = candidates[0];
  if (!selected) return null;
  const unit = selected.failedMetric.unit === "degrees" ? "°" : selected.failedMetric.unit === "normalized" ? " video widths" : "";
  return {
    failedMetric: selected.failedMetric,
    referenceMetric: selected.referenceMetric,
    observation: `${selected.failedMetric.label} measured ${selected.failedMetric.value}${unit} in the failed attempt and ${selected.referenceMetric.value}${unit} in the reference across visible 2D pose samples.`,
    reason: `${selected.failedMetric.label} differs between the two visible pose sequences.`,
  };
}

function nearestPoseFrame(attempt: CompletedAttempt, targetMs: number, startMs: number, endMs: number) {
  return poseFrames(attempt, startMs, endMs).reduce<PoseEvidenceFrame | null>((nearest, frame) =>
    !nearest || Math.abs(frame.time_ms - targetMs) < Math.abs(nearest.time_ms - targetMs) ? frame : nearest, null);
}

export function createMotionGroundedReview(
  jobId: string,
  attempts: Record<AttemptKind, CompletedAttempt>,
  origin: string,
  generatedAt = new Date().toISOString(),
): GroundedReviewOutput {
  const failed = attemptFacts(attempts.failed);
  const reference = attemptFacts(attempts.reference);
  const failedPose = completedPose(attempts.failed);
  const referencePose = completedPose(attempts.reference);
  const failedZones = failedPose ? stationaryEndpointContactZones(failedPose.frames) : [];
  const referenceZones = referencePose ? stationaryEndpointContactZones(referencePose.frames) : [];
  const sharedHolds = buildSharedHoldAnalysis({ failed: failedZones, reference: referenceZones });
  const contactDivergence = firstCandidateContactDivergence(sharedHolds);
  const failedPhases = attemptPhases("failed", attempts.failed, failedZones, sharedHolds.assignments.failed);
  const referencePhases = attemptPhases("reference", attempts.reference, referenceZones, sharedHolds.assignments.reference);
  const quality: EvidenceQuality = evidenceQuality(attempts.failed) === "medium"
    && evidenceQuality(attempts.reference) === "medium" ? "medium" : "low";
  const poseComparison = strongestPoseComparison(failedPhases, referencePhases);
  const movementDifference = failed.activeWindowMs - reference.activeWindowMs;
  const differenceMs = Math.abs(movementDifference);
  const comparison = movementDifference === 0
    ? "the same length as the reference window"
    : `${differenceMs} ms ${movementDifference > 0 ? "longer than" : "shorter than"} the reference window`;
  const cue = contactDivergence ? contactCue(contactDivergence) : cueFor(failed, reference);
  const mediaUrl = (kind: AttemptKind) => `${origin}/api/analysis/jobs/${encodeURIComponent(jobId)}/videos/${kind}`;
  const failedTargetMs = contactDivergence?.failed?.startMs ?? failed.peakMotionMs;
  const referenceTargetMs = contactDivergence?.reference?.startMs ?? reference.peakMotionMs;
  const failedFrame = nearestPoseFrame(attempts.failed, failedTargetMs, failed.mainStart, failed.mainEnd);
  const referenceFrame = nearestPoseFrame(attempts.reference, referenceTargetMs, reference.mainStart, reference.mainEnd);
  const failedFrameTime = failedFrame?.time_ms ?? failedTargetMs;
  const referenceFrameTime = referenceFrame?.time_ms ?? referenceTargetMs;
  const failedVisible = failedFrame ? Object.keys(poseLandmarkMap(failedFrame)) : [];
  const referenceVisible = referenceFrame ? Object.keys(poseLandmarkMap(referenceFrame)) : [];
  const hasPose = Boolean(failedPose && referencePose);
  const limitations = [
    hasPose
      ? "Pose landmarks are sampled, 2D model observations; they are not calibrated wall depth, force, load, fatigue, or a diagnosis."
      : "Pose evidence was unavailable for one or both clips, so this comparison falls back to phone motion timing.",
    "Colored endpoint zones are stationary hand/foot candidates only. They do not confirm a physical hold or contact.",
    "Occlusion, loose clothing, camera movement, perspective, and different framing can change the measurements.",
  ];
  const evidence: CvEvidence = {
    contract_version: "0.1.0",
    pipeline_version: hasPose ? "phone-shared-holds-v1" : "phone-motion-v1",
    route: {
      id: `phone-comparison-${jobId}`,
      name: "Shared phone candidate hold map",
      holds: sharedHolds.holds,
    },
    attempts: {
      failed: { video_url: mediaUrl("failed"), duration_ms: failed.durationMs, phases: failedPhases },
      reference: { video_url: mediaUrl("reference"), duration_ms: reference.durationMs, phases: referencePhases },
    },
    divergence_candidates: [{
      id: contactDivergence ? "D-PHONE-CONTACT-1" : hasPose ? "D-PHONE-POSE-1" : "D-PHONE-MOTION-1",
      phase_id: "P2",
      failed_metric_ids: poseComparison ? [poseComparison.failedMetric.id] : ["F-ACTIVE", "F-ENERGY"],
      reference_metric_ids: poseComparison ? [poseComparison.referenceMetric.id] : ["R-ACTIVE", "R-ENERGY"],
      reason: contactDivergence?.reason ?? poseComparison?.reason ?? `The visible movement window is ${comparison}.`,
      evidence_quality: quality,
    }],
    evidence_frames: [
      { frame_id: "F-POSE-KEY", attempt: "failed", phase_id: "P2", time_ms: failedFrameTime, image_url: "", caption: failedFrame ? "Visible pose sample nearest the failed attempt's peak-motion moment." : "Highest sampled pixel-motion moment in the failed attempt.", visible_landmarks: failedVisible },
      { frame_id: "R-POSE-KEY", attempt: "reference", phase_id: "P2", time_ms: referenceFrameTime, image_url: "", caption: referenceFrame ? "Visible pose sample nearest the reference attempt's peak-motion moment." : "Highest sampled pixel-motion moment in the reference attempt.", visible_landmarks: referenceVisible },
    ],
    limitations,
  };
  const metricIds = poseComparison
    ? [poseComparison.failedMetric.id, poseComparison.referenceMetric.id]
    : ["F-ACTIVE", "F-ENERGY", "R-ACTIVE", "R-ENERGY"];
  const observation = contactDivergence
    ? candidateContactObservation(contactDivergence)
    : poseComparison?.observation
    ?? `Measured visible movement windows were ${failed.activeWindowMs} ms (failed) and ${reference.activeWindowMs} ms (reference); mean pixel-motion energy was ${failed.meanMotion} and ${reference.meanMotion}.`;
  const review: Review = {
    contract_version: "0.1.0",
    summary: contactDivergence
      ? "The candidate hand/foot sequence first differs at the highlighted transition."
      : poseComparison
      ? `${poseComparison.failedMetric.label} is the clearest measured 2D pose difference in the main movement window.`
      : `The failed attempt's main visible movement window was ${comparison}.`,
    first_divergence: {
      phase_id: "P2",
      failed_frame_id: "F-POSE-KEY",
      reference_frame_id: "R-POSE-KEY",
      observation,
      inference: contactDivergence
        ? "This is a difference between stationary 2D endpoint zones. It may represent a different contact or placement, but the phone analysis cannot confirm a physical hold contact or why the outcome changed."
        : hasPose
        ? "The body shapes differ in the image. This can guide a controlled comparison, but 2D pose cannot establish hold contact, force, depth, pain, or the cause of the outcome."
        : "The pacing differs on camera. Pixel motion alone cannot establish a technical or biomechanical cause.",
      evidence_quality: quality,
      metric_ids: metricIds,
      alternative_explanations: ["The camera angle or crop differed between clips.", "A joint or endpoint was briefly occluded.", "The clips captured different portions of the attempt."],
    },
    timeline_marks: [
      { id: "T-SETUP", phase_id: "P1", at_ms: failed.mainStart, label: "Visible movement begins", category: "calculated", note: "First sustained frame-change window on the failed clip.", metric_ids: ["F-SETUP"] },
      { id: "T-POSE", phase_id: "P2", at_ms: failedFrameTime, label: contactDivergence ? "Candidate contact divergence" : hasPose ? "Compared pose sample" : "Highest sampled motion", category: "calculated", note: contactDivergence ? "First differing stationary endpoint-zone event after a matching candidate-contact prefix." : hasPose ? "Nearest usable pose sample to the failed clip's peak-motion moment." : "Largest exposure-compensated pixel change in the failed clip.", metric_ids: metricIds },
      { id: "T-SETTLE", phase_id: "P3", at_ms: failed.mainEnd, label: "Movement window ends", category: "calculated", note: "Last sustained frame-change window on the failed clip.", metric_ids: ["F-ACTIVE", "R-ACTIVE"] },
    ],
    one_cue: cue.cue,
    drill: cue.drill,
    limitations,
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
