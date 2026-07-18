import type {
  AnalysisAttemptInput,
  CompletedVideoEvidence,
  GroundedReviewOutput,
  OnDevicePoseEvidence,
  ConfirmedRouteMap,
} from "../../../../packages/contracts/src/analysis.ts";
import type {
  AttemptKind,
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
  projectedCenterOfMass,
  projectedMovementQuality,
  projectedSupportAnalysis,
  reachAndSpan,
  adaptiveStationaryEndpointContactZones,
  torsoLeanDegrees,
  type ContactZoneCandidate,
} from "./pose-biomechanics.ts";
import { poseLandmarkMap, stabilizePoseFrames, type PoseEvidenceFrame } from "./pose-evidence.ts";
import {
  buildSharedHoldAnalysis,
  buildConfirmedRouteAnalysis,
  firstCandidateContactDivergence,
  LIMB_FOR_ENDPOINT,
  type CandidateContactDivergence,
  type SharedHoldAnalysis,
} from "./shared-hold-analysis.ts";
import { buildRouteBetaGraph } from "./route-beta-graph.ts";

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

const stabilizedFrames = new WeakMap<object, PoseEvidenceFrame[]>();

function allPoseFrames(attempt: CompletedAttempt): PoseEvidenceFrame[] {
  const pose = completedPose(attempt);
  if (!pose) return [];
  const cached = stabilizedFrames.get(pose);
  if (cached) return cached;
  const frames = stabilizePoseFrames(pose.frames);
  stabilizedFrames.set(pose, frames);
  return frames;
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
  return allPoseFrames(attempt).filter((frame) => frame.time_ms >= startMs && frame.time_ms <= endMs);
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

function biomechanicsMetrics(frames: PoseEvidenceFrame[], zones: ContactZoneCandidate[] = []): MetricSpec[] {
  const angles = {
    "LEFT-ELBOW": [] as number[],
    "RIGHT-ELBOW": [] as number[],
    "LEFT-KNEE": [] as number[],
    "RIGHT-KNEE": [] as number[],
  };
  const hipXs: number[] = [];
  const wristRatios: number[] = [];
  const torsoLeans: number[] = [];
  const torsoLeanChanges: number[] = [];
  const centerXs: number[] = [];
  const centerYs: number[] = [];
  const supportSpans: number[] = [];
  const balanceMargins: number[] = [];
  const gravityMomentArms: number[] = [];
  let previousTorsoLean: number | null = null;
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
    if (torsoLean !== null) {
      torsoLeans.push(Math.abs(torsoLean));
      if (previousTorsoLean !== null) torsoLeanChanges.push(Math.abs(torsoLean - previousTorsoLean));
      previousTorsoLean = torsoLean;
    }
    const center = projectedCenterOfMass(points);
    if (center) {
      centerXs.push(center.x);
      centerYs.push(center.y);
    }
    const activeContacts = zones
      .filter((zone) => frame.time_ms >= zone.startMs && frame.time_ms <= zone.endMs)
      .map((zone) => zone.center);
    const support = projectedSupportAnalysis(points, activeContacts);
    if (support) {
      supportSpans.push(support.supportSpan);
      balanceMargins.push(support.signedBalanceMargin);
      gravityMomentArms.push(support.gravityMomentArmProxy);
    }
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
    if (values.length >= 3) specs.push({
      suffix: `${suffix}-RANGE`,
      label: `${angleLabels[suffix].replace("Mean ", "")} range`,
      value: Math.max(...values) - Math.min(...values),
      unit: "degrees",
      description: "Range between minimum and maximum visible 2D joint angle in this phase; perspective and occlusion affect it.",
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
  if (torsoLeanChanges.length >= 2) specs.push({
    suffix: "TORSO-ANGLE-CHANGE",
    label: "Mean torso-angle change",
    value: average(torsoLeanChanges),
    unit: "degrees",
    description: "Mean absolute image-plane torso-angle change between sampled frames; it is sampling-dependent and not angular velocity.",
  });
  if (centerXs.length >= 2 && centerYs.length >= 2) specs.push({
    suffix: "MASS-CENTER-TRAVEL",
    label: "Projected mass-center travel",
    value: Math.hypot(Math.max(...centerXs) - Math.min(...centerXs), Math.max(...centerYs) - Math.min(...centerYs)),
    unit: "normalized",
    description: "2D travel range of an anthropometrically weighted body-center proxy, normalized to the video frame; not calibrated center of mass.",
  });
  if (supportSpans.length >= 2) specs.push({
    suffix: "SUPPORT-SPAN",
    label: "Mean candidate support span",
    value: average(supportSpans),
    unit: "normalized",
    description: "Mean horizontal span of simultaneous stationary endpoint candidates; contacts are not confirmed.",
  });
  if (balanceMargins.length >= 2) specs.push({
    suffix: "BALANCE-MARGIN",
    label: "Mean projected balance margin",
    value: average(balanceMargins),
    unit: "normalized",
    description: "Signed horizontal margin from the projected body-mass center to the candidate support bounds; negative is outside the span, not proof of instability.",
  });
  if (gravityMomentArms.length >= 2) specs.push({
    suffix: "MOMENT-ARM",
    label: "Gravity moment-arm proxy",
    value: average(gravityMomentArms),
    unit: "ratio",
    description: "Horizontal body-center offset from candidate support center divided by visible torso length; this is not torque or force.",
  });
  const movementQuality = projectedMovementQuality(frames);
  if (movementQuality) {
    specs.push({
      suffix: "MASS-CENTER-PATH",
      label: "Projected mass-center path length",
      value: movementQuality.pathLength,
      unit: "normalized",
      description: "Total sampled 2D path length of the body-center proxy in video widths; it is not calibrated distance.",
    }, {
      suffix: "PATH-EFFICIENCY",
      label: "Projected path directness",
      value: movementQuality.pathEfficiency,
      unit: "ratio",
      description: "Net body-center displacement divided by sampled 2D path length; higher is more direct in the image, not necessarily better technique.",
    }, {
      suffix: "SPEED-VARIATION",
      label: "Projected speed variation",
      value: movementQuality.speedVariation,
      unit: "ratio",
      description: "Variation of sampled body-center image speed relative to its mean; frame spacing and perspective affect it.",
    }, {
      suffix: "TORSO-SCALE-VARIATION",
      label: "Visible torso-scale variation",
      value: movementQuality.torsoLengthVariation,
      unit: "ratio",
      description: "Variation in visible shoulder-to-hip length used as a perspective and tracking-quality warning, not body compression.",
    });
  }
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
    const poseMetrics = biomechanicsMetrics(frames, zones).map((spec) => metric(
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

export function createStandaloneMotionReview(
  jobId: string,
  attempt: CompletedAttempt,
  origin: string,
  generatedAt = new Date().toISOString(),
  routeMap?: ConfirmedRouteMap,
): GroundedReviewOutput {
  const facts = attemptFacts(attempt);
  const pose = completedPose(attempt);
  const stableFrames = allPoseFrames(attempt);
  const zones = pose ? adaptiveStationaryEndpointContactZones(stableFrames) : [];
  const holdAnalysis = routeMap
    ? buildConfirmedRouteAnalysis(routeMap, { failed: zones, reference: [] })
    : buildSharedHoldAnalysis({ failed: zones, reference: [] });
  const filteredZones = routeMap ? zones.filter((zone) => holdAnalysis.assignments.failed.has(zone.zoneId)) : zones;
  const phases = attemptPhases("failed", attempt, filteredZones, holdAnalysis.assignments.failed);
  const quality = evidenceQuality(attempt);
  const sequence = holdAnalysis.sequences.failed;
  const balanceSignals = stableFrames.map((frame) => {
    const activeContacts = filteredZones
      .filter((zone) => frame.time_ms >= zone.startMs && frame.time_ms <= zone.endMs)
      .map((zone) => zone.center);
    const landmarks = poseLandmarkMap(frame);
    const support = projectedSupportAnalysis(landmarks, activeContacts);
    const centers = bodyCenters(landmarks);
    const torsoScale = centers.shoulderCenter && centers.hipCenter
      ? Math.hypot(centers.shoulderCenter.x - centers.hipCenter.x, centers.shoulderCenter.y - centers.hipCenter.y)
      : null;
    return support && torsoScale ? { frame, support, normalizedMargin: support.signedBalanceMargin / torsoScale } : null;
  }).filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((left, right) => left.frame.time_ms - right.frame.time_ms);
  const sustainedExcursions: typeof balanceSignals[] = [];
  let excursion: typeof balanceSignals = [];
  const finishExcursion = () => {
    if (excursion.length >= 2 && excursion.at(-1)!.frame.time_ms - excursion[0].frame.time_ms >= 200) {
      sustainedExcursions.push(excursion);
    }
    excursion = [];
  };
  balanceSignals.forEach((signal) => {
    if (signal.normalizedMargin >= -0.075) {
      finishExcursion();
      return;
    }
    const previous = excursion.at(-1);
    if (previous && signal.frame.time_ms - previous.frame.time_ms > 2_500) finishExcursion();
    excursion.push(signal);
  });
  finishExcursion();
  const balanceMoment = sustainedExcursions.flat()
    .sort((left, right) => left.normalizedMargin - right.normalizedMargin)[0];
  const hasProjectedBalanceSignal = Boolean(balanceMoment);
  const gaps = sequence.slice(1).map((event, index) => ({
    from: sequence[index],
    to: event,
    gapMs: Math.max(0, event.startMs - sequence[index].endMs),
  })).sort((left, right) => right.gapMs - left.gapMs);
  const longestTransition = gaps[0];
  const hasMeaningfulPause = facts.longestStallMs >= 750;
  const focusTime = hasProjectedBalanceSignal
    ? balanceMoment!.frame.time_ms
    : hasMeaningfulPause && attempt.client_motion.keyMoments.longestStall
    ? Math.round((attempt.client_motion.keyMoments.longestStall.startMs + attempt.client_motion.keyMoments.longestStall.endMs) / 2)
    : longestTransition?.to.startMs ?? facts.peakMotionMs;
  const focusPhase = phases.find((phase) => focusTime >= phase.start_ms && focusTime <= phase.end_ms) ?? phases[1];
  const focusFrame = nearestPoseFrame(attempt, focusTime, focusPhase.start_ms, focusPhase.end_ms);
  const frameTime = focusFrame?.time_ms ?? focusTime;
  const visible = focusFrame ? Object.keys(poseLandmarkMap(focusFrame)) : [];
  const phaseMetricIds = focusPhase.metrics.map((item) => item.id);
  const metricIds = phaseMetricIds.length ? phaseMetricIds : ["F-ACTIVE", "F-ENERGY"];
  const transitionText = longestTransition
    ? `${longestTransition.from.limb.replace("_", " ")} near ${longestTransition.from.holdId} to ${longestTransition.to.limb.replace("_", " ")} near ${longestTransition.to.holdId}`
    : null;
  const summary = hasProjectedBalanceSignal
    ? "The projected body-mass center remains outside the horizontal candidate-support span across consecutive samples."
    : hasMeaningfulPause
    ? `The clearest review moment is a ${facts.longestStallMs} ms still window.`
    : transitionText
      ? `The clearest review moment is the candidate transition from ${transitionText}.`
      : "The clearest review moment is the highest sampled motion window.";
  const observation = hasProjectedBalanceSignal
    ? `Across a sustained sampled excursion, the weighted 2D body-center proxy reaches ${Math.abs(balanceMoment!.support.signedBalanceMargin).toFixed(3)} frame widths outside the horizontal span of ${balanceMoment!.support.contactCount} simultaneous stationary endpoint candidates; the normalized gravity moment-arm proxy is ${balanceMoment!.support.gravityMomentArmProxy.toFixed(3)}.`
    : hasMeaningfulPause
    ? `The phone measured a ${facts.longestStallMs} ms low-motion window during this attempt.`
    : transitionText
      ? `The sampled 2D endpoints show the longest candidate-contact transition from ${transitionText}${longestTransition!.gapMs ? `, separated by ${longestTransition!.gapMs} ms` : ""}.`
      : `The visible movement window lasted ${facts.activeWindowMs} ms with mean pixel-motion energy ${facts.meanMotion}.`;
  const cue = hasProjectedBalanceSignal
    ? {
        cue: "Test moving your hips back inside the highlighted candidate-support span before committing to the next reach.",
        drill: "Verify the real contacts at the highlighted frame, pause there, then record three controlled repetitions that move the hips across the support center before the next hand releases.",
      }
    : hasMeaningfulPause
    ? {
        cue: "Decide the next move before entering the highlighted pause.",
        drill: "Replay the highlighted window, name the next hand or foot before it begins, then record three attempts with that decision made in advance.",
      }
    : longestTransition
      ? {
          cue: `Rehearse the highlighted ${longestTransition.to.limb.replace("_", " ")} transition as one continuous action.`,
          drill: "Verify the real holds in the highlighted transition, then isolate and repeat that move three times from the same phone angle.",
        }
      : {
          cue: "Keep continuous intent through the highlighted movement window.",
          drill: "Replay the highlighted moment, choose the next visible action, and record three controlled repetitions without adding a pause.",
        };
  const routeGraph = routeMap ? buildRouteBetaGraph(holdAnalysis.holds, holdAnalysis.sequences, stableFrames, false) : undefined;
  const version = routeMap ? "0.2.0" as const : "0.1.0" as const;
  const limitations = [
    pose
      ? "Pose landmarks are sparse 2D observations; they cannot measure force, wall depth, fatigue, pain, or prove technical error."
      : "Pose evidence was unavailable, so this review uses visible pixel-motion timing only.",
    routeMap
      ? "Only user-confirmed target-color holds and explicit neutral-volume exceptions are used; contact remains a 2D candidate."
      : "Candidate hand and foot zones do not confirm physical hold contact or route membership.",
    "Without a reference send, highlighted moments are attention priorities, not proof that another technique would succeed.",
    "Camera movement, occlusion, perspective, and loose clothing can change the measurements.",
  ];
  const evidence: CvEvidence = {
    contract_version: version,
    pipeline_version: routeMap ? "phone-color-route-v2" : pose ? "phone-standalone-pose-v1" : "phone-standalone-motion-v1",
    route: {
      id: `phone-standalone-${jobId}`,
      name: routeMap ? "Color-locked route review" : "Single-attempt game review",
      holds: holdAnalysis.holds,
      ...(routeMap ? {
        color_filter: {
          display_hex: routeMap.target_color.display_hex,
          oklab: routeMap.target_color.value,
          tolerance: routeMap.target_color.tolerance,
          strict_off_color: true as const,
          confirmed_at: routeMap.confirmed_at,
        },
        graph: routeGraph,
      } : {}),
    },
    attempts: {
      failed: {
        video_url: `${origin}/api/analysis/jobs/${encodeURIComponent(jobId)}/videos/failed`,
        duration_ms: facts.durationMs,
        phases,
      },
    },
    divergence_candidates: [{
      id: hasProjectedBalanceSignal ? "A-PHONE-BALANCE-1" : hasMeaningfulPause ? "A-PHONE-PAUSE-1" : longestTransition ? "A-PHONE-TRANSITION-1" : "A-PHONE-MOTION-1",
      phase_id: focusPhase.phase_id,
      failed_metric_ids: metricIds,
      reason: summary,
      evidence_quality: quality,
    }],
    evidence_frames: [{
      frame_id: "F-FOCUS-1",
      attempt: "failed",
      phase_id: focusPhase.phase_id,
      time_ms: frameTime,
      image_url: "",
      caption: focusFrame ? "Nearest usable pose sample to the highlighted review moment." : "Highlighted motion-timing moment.",
      visible_landmarks: visible,
    }],
    limitations,
  };
  const timelineMarks: Review["timeline_marks"] = [
    { id: "T-START", phase_id: "P1", at_ms: facts.mainStart, label: "Movement begins", category: "calculated", note: "First sustained visible movement window.", metric_ids: ["F-SETUP"] },
    { id: "T-FOCUS", phase_id: focusPhase.phase_id, at_ms: frameTime, label: hasProjectedBalanceSignal ? "Projected support excursion" : hasMeaningfulPause ? "Longest pause" : longestTransition ? "Transition to review" : "Peak visible motion", category: "calculated", note: observation, metric_ids: metricIds },
    { id: "T-END", phase_id: "P3", at_ms: facts.mainEnd, label: "Movement ends", category: "calculated", note: "Last sustained visible movement window.", metric_ids: ["F-STALL"] },
  ];
  const review: Review = {
    contract_version: version,
    analysis_mode: "standalone",
    summary,
    first_divergence: {
      phase_id: focusPhase.phase_id,
      failed_frame_id: "F-FOCUS-1",
      observation,
      inference: "This moment is a useful place to inspect and rehearse. The video alone cannot prove that it caused the attempt outcome.",
      evidence_quality: quality,
      metric_ids: metricIds,
      alternative_explanations: ["The pause may have been intentional.", "A hold or limb may be occluded.", "The camera may have moved during the attempt."],
    },
    timeline_marks: timelineMarks,
    one_cue: cue.cue,
    drill: cue.drill,
    limitations,
  };
  const output: GroundedReviewOutput = { contract_version: version, job_id: jobId, generated_at: generatedAt, evidence, review };
  const validation = validateGroundedReviewOutput(output);
  if (!validation.valid) throw new Error(`standalone_review_invalid: ${validation.errors.join("; ")}`);
  return output;
}

export function createMotionGroundedReview(
  jobId: string,
  attempts: Record<AttemptKind, CompletedAttempt>,
  origin: string,
  generatedAt = new Date().toISOString(),
  routeMap?: ConfirmedRouteMap,
): GroundedReviewOutput {
  const failed = attemptFacts(attempts.failed);
  const reference = attemptFacts(attempts.reference);
  const failedPose = completedPose(attempts.failed);
  const referencePose = completedPose(attempts.reference);
  const failedStableFrames = allPoseFrames(attempts.failed);
  const referenceStableFrames = allPoseFrames(attempts.reference);
  const failedZones = failedPose ? adaptiveStationaryEndpointContactZones(failedStableFrames) : [];
  const referenceZones = referencePose ? adaptiveStationaryEndpointContactZones(referenceStableFrames) : [];
  const sharedHolds = routeMap
    ? buildConfirmedRouteAnalysis(routeMap, { failed: failedZones, reference: referenceZones })
    : buildSharedHoldAnalysis({ failed: failedZones, reference: referenceZones });
  const filteredFailedZones = routeMap ? failedZones.filter((zone) => sharedHolds.assignments.failed.has(zone.zoneId)) : failedZones;
  const filteredReferenceZones = routeMap ? referenceZones.filter((zone) => sharedHolds.assignments.reference.has(zone.zoneId)) : referenceZones;
  const contactDivergence = firstCandidateContactDivergence(sharedHolds);
  const failedPhases = attemptPhases("failed", attempts.failed, filteredFailedZones, sharedHolds.assignments.failed);
  const referencePhases = attemptPhases("reference", attempts.reference, filteredReferenceZones, sharedHolds.assignments.reference);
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
  const routeGraph = routeMap ? buildRouteBetaGraph(
    sharedHolds.holds,
    sharedHolds.sequences,
    [...failedStableFrames, ...referenceStableFrames],
    true,
  ) : undefined;
  const version = routeMap ? "0.2.0" as const : "0.1.0" as const;
  const limitations = [
    hasPose
      ? "Pose landmarks are sampled, 2D model observations; they are not calibrated wall depth, force, load, fatigue, or a diagnosis."
      : "Pose evidence was unavailable for one or both clips, so this comparison falls back to phone motion timing.",
    routeMap
      ? "Off-color endpoint zones are excluded. Confirmed polygons establish route membership, not physical contact."
      : "Colored endpoint zones are stationary hand/foot candidates only. They do not confirm a physical hold or contact.",
    "Occlusion, loose clothing, camera movement, perspective, and different framing can change the measurements.",
  ];
  const evidence: CvEvidence = {
    contract_version: version,
    pipeline_version: routeMap ? "phone-color-route-comparison-v2" : hasPose ? "phone-shared-holds-v1" : "phone-motion-v1",
    route: {
      id: `phone-comparison-${jobId}`,
      name: routeMap ? "Color-locked route comparison" : "Shared phone candidate hold map",
      holds: sharedHolds.holds,
      ...(routeMap ? {
        color_filter: {
          display_hex: routeMap.target_color.display_hex,
          oklab: routeMap.target_color.value,
          tolerance: routeMap.target_color.tolerance,
          strict_off_color: true as const,
          confirmed_at: routeMap.confirmed_at,
        },
        graph: routeGraph,
      } : {}),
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
    contract_version: version,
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
    contract_version: version,
    job_id: jobId,
    generated_at: generatedAt,
    evidence,
    review,
  };
  const validation = validateGroundedReviewOutput(output);
  if (!validation.valid) throw new Error(`motion_review_invalid: ${validation.errors.join("; ")}`);
  return output;
}
