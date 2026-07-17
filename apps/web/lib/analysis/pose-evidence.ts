export const MEDIAPIPE_POSE_LANDMARK_NAMES = [
  "nose",
  "left_eye_inner",
  "left_eye",
  "left_eye_outer",
  "right_eye_inner",
  "right_eye",
  "right_eye_outer",
  "left_ear",
  "right_ear",
  "mouth_left",
  "mouth_right",
  "left_shoulder",
  "right_shoulder",
  "left_elbow",
  "right_elbow",
  "left_wrist",
  "right_wrist",
  "left_pinky",
  "right_pinky",
  "left_index",
  "right_index",
  "left_thumb",
  "right_thumb",
  "left_hip",
  "right_hip",
  "left_knee",
  "right_knee",
  "left_ankle",
  "right_ankle",
  "left_heel",
  "right_heel",
  "left_foot_index",
  "right_foot_index",
] as const;

export const SENDSEI_POSE_LANDMARK_NAMES = [
  "nose",
  "left_shoulder",
  "right_shoulder",
  "left_elbow",
  "right_elbow",
  "left_wrist",
  "right_wrist",
  "left_hip",
  "right_hip",
  "left_knee",
  "right_knee",
  "left_ankle",
  "right_ankle",
  "left_heel",
  "right_heel",
  "left_foot_index",
  "right_foot_index",
] as const;

export type PoseLandmarkName = (typeof SENDSEI_POSE_LANDMARK_NAMES)[number];
export type PoseLandmarkSample = [number, number, number];

export type RawNormalizedLandmark = {
  x: number;
  y: number;
  z: number;
  visibility: number;
};

export type PoseEvidenceFrame = {
  time_ms: number;
  points: Array<PoseLandmarkSample | null>;
};

export type PoseFrameObservation = {
  frame: PoseEvidenceFrame;
  visiblePointCount: number;
  coverage: number;
  meanVisibility: number;
  usable: boolean;
};

export type VisiblePoseLandmark = {
  name: PoseLandmarkName;
  x: number;
  y: number;
  visibility: number;
};

export type PoseCoverageSummary = {
  requestedSampleCount: number;
  usableFrameCount: number;
  usableFrameRatio: number;
  coverage: number;
  meanVisibility: number;
};

const mediaPipeIndex = new Map(
  MEDIAPIPE_POSE_LANDMARK_NAMES.map((name, index) => [name, index]),
);
const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
const mean = (values: number[]) => values.length
  ? values.reduce((total, value) => total + value, 0) / values.length
  : 0;

function visibleSample(
  landmark: RawNormalizedLandmark | undefined,
  minimumVisibility: number,
): PoseLandmarkSample | null {
  if (
    !landmark
    || !Number.isFinite(landmark.x)
    || !Number.isFinite(landmark.y)
    || !Number.isFinite(landmark.visibility)
    || landmark.x < -0.5
    || landmark.x > 1.5
    || landmark.y < -0.5
    || landmark.y > 1.5
    || landmark.visibility < minimumVisibility
  ) return null;
  return [round(landmark.x), round(landmark.y), round(landmark.visibility)];
}

export function buildPoseFrameObservation(
  timestampMs: number,
  rawLandmarks: RawNormalizedLandmark[] | undefined,
  minimumVisibility = 0.55,
): PoseFrameObservation {
  const points = SENDSEI_POSE_LANDMARK_NAMES.map((name) => (
    visibleSample(rawLandmarks?.[mediaPipeIndex.get(name)!], minimumVisibility)
  ));
  const visible = points.filter((point): point is PoseLandmarkSample => point !== null);
  const corePairsPresent = (
    (points[1] !== null || points[2] !== null)
    && (points[7] !== null || points[8] !== null)
    && (points[5] !== null || points[6] !== null || points[13] !== null || points[14] !== null)
  );
  return {
    frame: { time_ms: timestampMs, points },
    visiblePointCount: visible.length,
    coverage: round(visible.length / SENDSEI_POSE_LANDMARK_NAMES.length),
    meanVisibility: round(mean(visible.map((point) => point[2]))),
    usable: visible.length >= 9 && corePairsPresent,
  };
}

export function summarizePoseCoverage(
  observations: PoseFrameObservation[],
): PoseCoverageSummary {
  const usableFrameCount = observations.filter((observation) => observation.usable).length;
  return {
    requestedSampleCount: observations.length,
    usableFrameCount,
    usableFrameRatio: round(observations.length ? usableFrameCount / observations.length : 0),
    coverage: round(mean(observations.map((observation) => observation.coverage))),
    meanVisibility: round(mean(observations.map((observation) => observation.meanVisibility))),
  };
}

export function poseLandmarkMap(
  frame: PoseEvidenceFrame,
): Partial<Record<PoseLandmarkName, VisiblePoseLandmark>> {
  const entries = frame.points.flatMap((point, index) => {
    const name = SENDSEI_POSE_LANDMARK_NAMES[index];
    return point && name
      ? [[name, { name, x: point[0], y: point[1], visibility: point[2] }] as const]
      : [];
  });
  return Object.fromEntries(entries);
}

export function selectPoseSampleTimestamps(durationMs: number, requestedCount: number): number[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return [];
  const count = Math.round(Math.min(24, Math.max(6, requestedCount)));
  return Array.from(
    { length: count },
    (_, index) => Math.round(((2 * index + 1) * durationMs) / (2 * count)),
  );
}
