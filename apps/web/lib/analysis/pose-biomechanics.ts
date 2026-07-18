import {
  poseLandmarkMap,
  type PoseEvidenceFrame,
  type PoseLandmarkName,
  type VisiblePoseLandmark,
} from "./pose-evidence.ts";

export type Point2D = { x: number; y: number };

export type PoseCenters = {
  shoulderCenter: Point2D | null;
  hipCenter: Point2D | null;
};

export type ReachAndSpan = {
  leftArmReach: number | null;
  rightArmReach: number | null;
  wristSpan: number | null;
  shoulderSpan: number | null;
  wristSpanToTorso: number | null;
};

export type ProjectedSupportAnalysis = {
  centerOfMass: Point2D;
  supportCenter: Point2D;
  supportSpan: number;
  horizontalOffset: number;
  signedBalanceMargin: number;
  gravityMomentArmProxy: number;
  contactCount: number;
};

export type ProjectedMovementQuality = {
  sampleCount: number;
  pathLength: number;
  netDisplacement: number;
  pathEfficiency: number;
  speedVariation: number;
  torsoLengthVariation: number;
};

export const STATIONARY_ENDPOINTS = [
  "left_wrist",
  "right_wrist",
  "left_heel",
  "right_heel",
  "left_foot_index",
  "right_foot_index",
] as const satisfies readonly PoseLandmarkName[];

export type StationaryEndpointName = (typeof STATIONARY_ENDPOINTS)[number];

export type ContactZoneCandidate = {
  zoneId: string;
  endpoint: StationaryEndpointName;
  label: "candidate" | "ambiguous";
  startMs: number;
  endMs: number;
  sampleCount: number;
  center: Point2D;
  radius: number;
  meanVisibility: number;
  basis: "stationary_visible_endpoint";
};

type StationaryZoneOptions = {
  minimumSamples?: number;
  minimumDurationMs?: number;
  maximumGapMs?: number;
  maximumStep?: number;
  maximumRadius?: number;
  candidateRadius?: number;
  candidateVisibility?: number;
};

const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

export function distance2d(first: Point2D, second: Point2D): number {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

export function midpoint(first: Point2D | undefined, second: Point2D | undefined): Point2D | null {
  if (!first || !second) return null;
  return { x: round((first.x + second.x) / 2), y: round((first.y + second.y) / 2) };
}

export function jointAngleDegrees(
  first: Point2D | undefined,
  vertex: Point2D | undefined,
  last: Point2D | undefined,
): number | null {
  if (!first || !vertex || !last) return null;
  const firstVector = { x: first.x - vertex.x, y: first.y - vertex.y };
  const lastVector = { x: last.x - vertex.x, y: last.y - vertex.y };
  const denominator = Math.hypot(firstVector.x, firstVector.y)
    * Math.hypot(lastVector.x, lastVector.y);
  if (denominator <= Number.EPSILON) return null;
  const cosine = Math.min(1, Math.max(-1, (
    firstVector.x * lastVector.x + firstVector.y * lastVector.y
  ) / denominator));
  return round(Math.acos(cosine) * 180 / Math.PI);
}

export function bodyCenters(
  landmarks: Partial<Record<PoseLandmarkName, Point2D>>,
): PoseCenters {
  return {
    shoulderCenter: midpoint(landmarks.left_shoulder, landmarks.right_shoulder),
    hipCenter: midpoint(landmarks.left_hip, landmarks.right_hip),
  };
}

export function torsoLeanDegrees(
  landmarks: Partial<Record<PoseLandmarkName, Point2D>>,
): number | null {
  const centers = bodyCenters(landmarks);
  if (!centers.shoulderCenter || !centers.hipCenter) return null;
  const horizontal = centers.shoulderCenter.x - centers.hipCenter.x;
  const vertical = centers.hipCenter.y - centers.shoulderCenter.y;
  if (Math.hypot(horizontal, vertical) <= Number.EPSILON) return null;
  return round(Math.atan2(horizontal, vertical) * 180 / Math.PI);
}

/**
 * Weighted 2D body-mass-center proxy. The weights approximate body segment
 * proportions but the result is not a calibrated 3D center of mass.
 */
export function projectedCenterOfMass(
  landmarks: Partial<Record<PoseLandmarkName, Point2D>>,
): Point2D | null {
  const centers = bodyCenters(landmarks);
  const weighted: Array<{ point: Point2D | null | undefined; weight: number }> = [
    { point: midpoint(centers.shoulderCenter ?? undefined, centers.hipCenter ?? undefined), weight: 0.5 },
    { point: landmarks.nose, weight: 0.08 },
    { point: midpoint(landmarks.left_shoulder, landmarks.left_elbow), weight: 0.03 },
    { point: midpoint(landmarks.left_elbow, landmarks.left_wrist), weight: 0.02 },
    { point: midpoint(landmarks.right_shoulder, landmarks.right_elbow), weight: 0.03 },
    { point: midpoint(landmarks.right_elbow, landmarks.right_wrist), weight: 0.02 },
    { point: midpoint(landmarks.left_hip, landmarks.left_knee), weight: 0.1 },
    { point: midpoint(landmarks.left_knee, landmarks.left_ankle), weight: 0.06 },
    { point: midpoint(landmarks.right_hip, landmarks.right_knee), weight: 0.1 },
    { point: midpoint(landmarks.right_knee, landmarks.right_ankle), weight: 0.06 },
  ].filter((item) => item.point);
  const totalWeight = weighted.reduce((total, item) => total + item.weight, 0);
  if (totalWeight < 0.5) return null;
  return {
    x: round(weighted.reduce((total, item) => total + item.point!.x * item.weight, 0) / totalWeight),
    y: round(weighted.reduce((total, item) => total + item.point!.y * item.weight, 0) / totalWeight),
  };
}

/**
 * Image-plane support and moment-arm proxies from candidate contact centers.
 * A negative balance margin means the projected mass center is horizontally
 * outside the candidate-contact span. This is not a force or fall prediction.
 */
export function projectedSupportAnalysis(
  landmarks: Partial<Record<PoseLandmarkName, Point2D>>,
  candidateContacts: Point2D[],
): ProjectedSupportAnalysis | null {
  const centerOfMass = projectedCenterOfMass(landmarks);
  if (!centerOfMass || candidateContacts.length < 2) return null;
  const minX = Math.min(...candidateContacts.map((point) => point.x));
  const maxX = Math.max(...candidateContacts.map((point) => point.x));
  const minY = Math.min(...candidateContacts.map((point) => point.y));
  const maxY = Math.max(...candidateContacts.map((point) => point.y));
  const supportCenter = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const supportSpan = maxX - minX;
  const horizontalOffset = centerOfMass.x - supportCenter.x;
  const signedBalanceMargin = Math.min(centerOfMass.x - minX, maxX - centerOfMass.x);
  const torso = bodyCenters(landmarks);
  const torsoLength = torso.shoulderCenter && torso.hipCenter
    ? distance2d(torso.shoulderCenter, torso.hipCenter)
    : 1;
  return {
    centerOfMass,
    supportCenter: { x: round(supportCenter.x), y: round(supportCenter.y) },
    supportSpan: round(supportSpan),
    horizontalOffset: round(horizontalOffset),
    signedBalanceMargin: round(signedBalanceMargin),
    gravityMomentArmProxy: round(Math.abs(horizontalOffset) / Math.max(torsoLength, 0.001)),
    contactCount: candidateContacts.length,
  };
}

export function reachAndSpan(
  landmarks: Partial<Record<PoseLandmarkName, Point2D>>,
): ReachAndSpan {
  const centers = bodyCenters(landmarks);
  const torso = centers.shoulderCenter && centers.hipCenter
    ? distance2d(centers.shoulderCenter, centers.hipCenter)
    : null;
  const leftArmReach = landmarks.left_shoulder && landmarks.left_wrist
    ? distance2d(landmarks.left_shoulder, landmarks.left_wrist)
    : null;
  const rightArmReach = landmarks.right_shoulder && landmarks.right_wrist
    ? distance2d(landmarks.right_shoulder, landmarks.right_wrist)
    : null;
  const wristSpan = landmarks.left_wrist && landmarks.right_wrist
    ? distance2d(landmarks.left_wrist, landmarks.right_wrist)
    : null;
  const shoulderSpan = landmarks.left_shoulder && landmarks.right_shoulder
    ? distance2d(landmarks.left_shoulder, landmarks.right_shoulder)
    : null;
  return {
    leftArmReach: leftArmReach === null ? null : round(leftArmReach),
    rightArmReach: rightArmReach === null ? null : round(rightArmReach),
    wristSpan: wristSpan === null ? null : round(wristSpan),
    shoulderSpan: shoulderSpan === null ? null : round(shoulderSpan),
    wristSpanToTorso: wristSpan !== null && torso !== null && torso > Number.EPSILON
      ? round(wristSpan / torso)
      : null,
  };
}

export function projectedMovementQuality(frames: PoseEvidenceFrame[]): ProjectedMovementQuality | null {
  const observations = frames.flatMap((frame) => {
    const points = poseLandmarkMap(frame);
    const center = projectedCenterOfMass(points);
    const centers = bodyCenters(points);
    const torsoLength = centers.shoulderCenter && centers.hipCenter
      ? distance2d(centers.shoulderCenter, centers.hipCenter)
      : null;
    return center && torsoLength ? [{ timeMs: frame.time_ms, center, torsoLength }] : [];
  });
  if (observations.length < 4) return null;
  const steps = observations.slice(1).map((item, index) => {
    const previous = observations[index];
    const distance = distance2d(previous.center, item.center);
    const seconds = Math.max(0.001, (item.timeMs - previous.timeMs) / 1000);
    return { distance, speed: distance / seconds };
  });
  const pathLength = steps.reduce((total, item) => total + item.distance, 0);
  const netDisplacement = distance2d(observations[0].center, observations.at(-1)!.center);
  const meanSpeed = steps.reduce((total, item) => total + item.speed, 0) / steps.length;
  const speedDeviation = Math.sqrt(steps.reduce((total, item) => total + (item.speed - meanSpeed) ** 2, 0) / steps.length);
  const torsoLengths = observations.map((item) => item.torsoLength);
  const meanTorso = torsoLengths.reduce((total, value) => total + value, 0) / torsoLengths.length;
  const torsoDeviation = Math.sqrt(torsoLengths.reduce((total, value) => total + (value - meanTorso) ** 2, 0) / torsoLengths.length);
  return {
    sampleCount: observations.length,
    pathLength: round(pathLength),
    netDisplacement: round(netDisplacement),
    pathEfficiency: round(pathLength > 0.001 ? Math.min(1, netDisplacement / pathLength) : 1),
    speedVariation: round(meanSpeed > 0.001 ? speedDeviation / meanSpeed : 0),
    torsoLengthVariation: round(meanTorso > 0.001 ? torsoDeviation / meanTorso : 0),
  };
}

export function adaptiveStationaryEndpointContactZones(frames: PoseEvidenceFrame[]): ContactZoneCandidate[] {
  const torsoLengths = frames.flatMap((frame) => {
    const centers = bodyCenters(poseLandmarkMap(frame));
    return centers.shoulderCenter && centers.hipCenter ? [distance2d(centers.shoulderCenter, centers.hipCenter)] : [];
  }).sort((left, right) => left - right);
  const scale = torsoLengths[Math.floor(torsoLengths.length / 2)] ?? 0.18;
  const ordered = [...frames].sort((left, right) => left.time_ms - right.time_ms);
  const gaps = ordered.slice(1)
    .map((frame, index) => frame.time_ms - ordered[index].time_ms)
    .filter((gap) => gap > 0 && Number.isFinite(gap))
    .sort((left, right) => left - right);
  const medianGap = gaps[Math.floor(gaps.length / 2)] ?? 250;
  return stationaryEndpointContactZones(frames, {
    // Sampling is capped on-device, so long clips naturally have wider frame
    // gaps. Scale dwell/gap thresholds by measured cadence rather than making
    // contacts disappear beyond roughly 18 seconds.
    minimumDurationMs: Math.max(250, Math.round(medianGap * 1.5)),
    maximumGapMs: Math.min(3_000, Math.max(650, Math.round(medianGap * 1.35))),
    maximumStep: Math.min(0.05, Math.max(0.014, scale * 0.16)),
    maximumRadius: Math.min(0.07, Math.max(0.025, scale * 0.3)),
    candidateRadius: Math.min(0.032, Math.max(0.012, scale * 0.13)),
  });
}

function finalizeZone(
  endpoint: StationaryEndpointName,
  samples: Array<{ timestampMs: number; point: VisiblePoseLandmark }>,
  options: Required<StationaryZoneOptions>,
): ContactZoneCandidate | null {
  if (
    samples.length < options.minimumSamples
    || samples.at(-1)!.timestampMs - samples[0].timestampMs < options.minimumDurationMs
  ) return null;
  const center = {
    x: samples.reduce((total, sample) => total + sample.point.x, 0) / samples.length,
    y: samples.reduce((total, sample) => total + sample.point.y, 0) / samples.length,
  };
  const radius = Math.max(...samples.map((sample) => distance2d(center, sample.point)));
  if (radius > options.maximumRadius) return null;
  const meanVisibility = samples.reduce(
    (total, sample) => total + sample.point.visibility,
    0,
  ) / samples.length;
  const startMs = samples[0].timestampMs;
  const endMs = samples.at(-1)!.timestampMs;
  return {
    zoneId: `${endpoint}_${startMs}_${endMs}`,
    endpoint,
    label: radius <= options.candidateRadius && meanVisibility >= options.candidateVisibility
      ? "candidate"
      : "ambiguous",
    startMs,
    endMs,
    sampleCount: samples.length,
    center: { x: round(center.x), y: round(center.y) },
    radius: round(radius),
    meanVisibility: round(meanVisibility),
    basis: "stationary_visible_endpoint",
  };
}

export function stationaryEndpointContactZones(
  frames: PoseEvidenceFrame[],
  configured: StationaryZoneOptions = {},
): ContactZoneCandidate[] {
  const options: Required<StationaryZoneOptions> = {
    minimumSamples: configured.minimumSamples ?? 3,
    minimumDurationMs: configured.minimumDurationMs ?? 300,
    maximumGapMs: configured.maximumGapMs ?? 750,
    maximumStep: configured.maximumStep ?? 0.025,
    maximumRadius: configured.maximumRadius ?? 0.04,
    candidateRadius: configured.candidateRadius ?? 0.02,
    candidateVisibility: configured.candidateVisibility ?? 0.75,
  };
  const orderedFrames = [...frames].sort((left, right) => left.time_ms - right.time_ms);
  const zones: ContactZoneCandidate[] = [];

  for (const endpoint of STATIONARY_ENDPOINTS) {
    let run: Array<{ timestampMs: number; point: VisiblePoseLandmark }> = [];
    const finish = () => {
      const zone = finalizeZone(endpoint, run, options);
      if (zone) zones.push(zone);
      run = [];
    };

    for (const frame of orderedFrames) {
      const point = poseLandmarkMap(frame)[endpoint];
      if (!point) {
        finish();
        continue;
      }
      const previous = run.at(-1);
      const exceedsGap = previous && frame.time_ms - previous.timestampMs > options.maximumGapMs;
      const exceedsStep = previous && distance2d(previous.point, point) > options.maximumStep;
      const exceedsRadius = run.length && distance2d(run[0].point, point) > options.maximumRadius * 2;
      if (exceedsGap || exceedsStep || exceedsRadius) finish();
      run.push({ timestampMs: frame.time_ms, point });
    }
    finish();
  }

  return zones.sort((left, right) => (
    left.startMs - right.startMs || left.endpoint.localeCompare(right.endpoint)
  ));
}
