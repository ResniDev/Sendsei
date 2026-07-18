import type { PoseLandmarker } from "@mediapipe/tasks-vision";

import {
  buildPoseFrameObservation,
  poseLandmarkMap,
  stabilizePoseFrames,
  type PoseEvidenceFrame,
  type PoseLandmarkSample,
} from "./pose-evidence";
import {
  jointAngleDegrees,
  projectedCenterOfMass,
  projectedMovementQuality,
  torsoLeanDegrees,
} from "./pose-biomechanics";
import { POSE_MODEL_PATH, POSE_WASM_ROOT } from "./browser-pose-landmarker";

export type LiveClimbingUpdate = {
  status: "warming_up" | "tracking" | "limited";
  timestampMs: number;
  inferenceMs: number;
  processingFps: number;
  coverage: number;
  points: Array<PoseLandmarkSample | null>;
  metrics: {
    torsoLeanDegrees: number | null;
    projectedCenter: { x: number; y: number } | null;
    leftElbowDegrees: number | null;
    rightElbowDegrees: number | null;
    leftKneeDegrees: number | null;
    rightKneeDegrees: number | null;
    movementStability: number | null;
  };
};

export type LivePoseSession = { stop: () => void };

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Low-resolution, load-shedding live pose analysis for camera setup. It emits
 * projected 2D cues only and keeps all frames in browser memory.
 */
export async function startLiveClimbingAnalysis(
  video: HTMLVideoElement,
  onUpdate: (update: LiveClimbingUpdate) => void,
): Promise<LivePoseSession> {
  const response = await fetch(POSE_MODEL_PATH, { method: "HEAD", cache: "force-cache" });
  if (!response.ok) throw new Error("The bundled pose model is unavailable.");

  const hints = navigator as Navigator & { deviceMemory?: number };
  const constrained = (hints.hardwareConcurrency ?? 8) <= 4 || (hints.deviceMemory ?? 8) <= 4;
  const maximumDimension = constrained ? 192 : 224;
  const scale = Math.min(1, maximumDimension / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvas processing is unavailable.");

  let landmarker: PoseLandmarker;
  try {
    const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
    const vision = await FilesetResolver.forVisionTasks(POSE_WASM_ROOT);
    landmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: POSE_MODEL_PATH, delegate: "CPU" },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.45,
      minPosePresenceConfidence: 0.45,
      minTrackingConfidence: 0.45,
      outputSegmentationMasks: false,
    });
  } catch (error) {
    canvas.width = 1;
    canvas.height = 1;
    throw error;
  }

  let stopped = false;
  let busy = false;
  let desiredFps = constrained ? 4 : 7;
  let callbackId: number | null = null;
  let timerId: ReturnType<typeof globalThis.setTimeout> | null = null;
  let lastInferenceAt = 0;
  let lastEmissionAt = 0;
  let runtimeTimestamp = 0;
  let latencyAverage = 0;
  const recentFrames: PoseEvidenceFrame[] = [];

  const cancelScheduled = () => {
    if (callbackId !== null && "cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(callbackId);
    if (timerId !== null) globalThis.clearTimeout(timerId);
    callbackId = null;
    timerId = null;
  };

  const schedule = (run: () => void) => {
    if (stopped) return;
    if ("requestVideoFrameCallback" in video) {
      callbackId = video.requestVideoFrameCallback(() => run());
    } else {
      timerId = globalThis.setTimeout(run, Math.round(1_000 / desiredFps));
    }
  };

  const processFrame = async () => {
    if (stopped) return;
    const now = performance.now();
    if (busy || now - lastInferenceAt < 1_000 / desiredFps || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      schedule(() => void processFrame());
      return;
    }
    busy = true;
    lastInferenceAt = now;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    runtimeTimestamp = Math.max(runtimeTimestamp + 1, Math.round(now));
    const started = performance.now();
    try {
      const result = landmarker.detectForVideo(canvas, runtimeTimestamp);
      const inferenceMs = performance.now() - started;
      latencyAverage = latencyAverage ? latencyAverage * 0.75 + inferenceMs * 0.25 : inferenceMs;
      if (latencyAverage > 1_000 / desiredFps * 0.9) desiredFps = Math.max(3, desiredFps - 1);
      else if (latencyAverage < 1_000 / desiredFps * 0.48) desiredFps = Math.min(constrained ? 6 : 9, desiredFps + 0.2);

      const observed = buildPoseFrameObservation(runtimeTimestamp, result.landmarks[0], 0.5);
      result.close();
      if (observed.usable) {
        recentFrames.push(observed.frame);
        if (recentFrames.length > 12) recentFrames.shift();
      }
      const stable = stabilizePoseFrames(recentFrames);
      const frame = stable.at(-1) ?? observed.frame;
      const points = poseLandmarkMap(frame);
      const movement = projectedMovementQuality(stable);
      if (now - lastEmissionAt >= 225) {
        lastEmissionAt = now;
        onUpdate({
          status: observed.usable ? "tracking" : recentFrames.length ? "limited" : "warming_up",
          timestampMs: runtimeTimestamp,
          inferenceMs: round(inferenceMs),
          processingFps: round(desiredFps),
          coverage: observed.coverage,
          points: frame.points,
          metrics: {
            torsoLeanDegrees: torsoLeanDegrees(points),
            projectedCenter: projectedCenterOfMass(points),
            leftElbowDegrees: jointAngleDegrees(points.left_shoulder, points.left_elbow, points.left_wrist),
            rightElbowDegrees: jointAngleDegrees(points.right_shoulder, points.right_elbow, points.right_wrist),
            leftKneeDegrees: jointAngleDegrees(points.left_hip, points.left_knee, points.left_ankle),
            rightKneeDegrees: jointAngleDegrees(points.right_hip, points.right_knee, points.right_ankle),
            movementStability: movement ? Math.max(0, Math.min(1, 1 - movement.speedVariation)) : null,
          },
        });
      }
    } catch {
      desiredFps = 3;
      const frame = recentFrames.at(-1);
      onUpdate({
        status: "limited",
        timestampMs: runtimeTimestamp,
        inferenceMs: round(performance.now() - started),
        processingFps: desiredFps,
        coverage: 0,
        points: frame?.points ?? [],
        metrics: {
          torsoLeanDegrees: null,
          projectedCenter: null,
          leftElbowDegrees: null,
          rightElbowDegrees: null,
          leftKneeDegrees: null,
          rightKneeDegrees: null,
          movementStability: null,
        },
      });
    } finally {
      busy = false;
      schedule(() => void processFrame());
    }
  };

  onUpdate({
    status: "warming_up",
    timestampMs: 0,
    inferenceMs: 0,
    processingFps: desiredFps,
    coverage: 0,
    points: [],
    metrics: {
      torsoLeanDegrees: null,
      projectedCenter: null,
      leftElbowDegrees: null,
      rightElbowDegrees: null,
      leftKneeDegrees: null,
      rightKneeDegrees: null,
      movementStability: null,
    },
  });
  schedule(() => void processFrame());

  return {
    stop: () => {
      stopped = true;
      cancelScheduled();
      try { landmarker.close(); } catch { /* cleanup only */ }
      canvas.width = 1;
      canvas.height = 1;
    },
  };
}
