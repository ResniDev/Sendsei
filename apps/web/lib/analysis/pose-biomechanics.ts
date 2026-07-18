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
