import {
  poseLandmarkMap,
  stabilizePoseFrames,
  type PoseEvidenceFrame,
  type PoseFrameObservation,
  type PoseLandmarkSample,
} from "./pose-evidence";
import { jointAngleDegrees, projectedCenterOfMass, projectedMovementQuality, torsoLeanDegrees } from "./pose-biomechanics";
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

/** MediaPipe runs exclusively in a worker so recording cannot be stalled by detectForVideo(). */
export async function startLiveClimbingAnalysis(video: HTMLVideoElement, onUpdate: (update: LiveClimbingUpdate) => void): Promise<LivePoseSession> {
  if (typeof Worker === "undefined" || typeof createImageBitmap === "undefined") throw new Error("Worker pose is unavailable.");
  const response = await fetch(POSE_MODEL_PATH, { method: "HEAD", cache: "force-cache" });
  if (!response.ok) throw new Error("The bundled pose model is unavailable.");

  const hints = navigator as Navigator & { deviceMemory?: number };
  const constrained = (hints.hardwareConcurrency ?? 8) <= 4 || (hints.deviceMemory ?? 8) <= 4;
  let maximumDimension = constrained ? 192 : 224;
  let desiredFps = constrained ? 4 : 7;
  let stopped = false;
  let busy = false;
  let lastInferenceAt = 0;
  let runtimeTimestamp = 0;
  let latencyAverage = 0;
  let callbackId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const recentFrames: PoseEvidenceFrame[] = [];
  const worker = new Worker(new URL("./live-pose.worker.ts", import.meta.url), { type: "module" });

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Pose worker startup timed out.")), 15_000);
    worker.onmessage = (event) => {
      if (event.data?.type === "ready") { clearTimeout(timeout); resolve(); }
      else if (event.data?.type === "error") { clearTimeout(timeout); reject(new Error(event.data.message)); }
    };
    worker.postMessage({ type: "init", modelPath: new URL(POSE_MODEL_PATH, location.origin).toString(), wasmRoot: new URL(POSE_WASM_ROOT, location.origin).toString() });
  });

  const emptyMetrics = () => ({ torsoLeanDegrees: null, projectedCenter: null, leftElbowDegrees: null, rightElbowDegrees: null, leftKneeDegrees: null, rightKneeDegrees: null, movementStability: null });
  const cancelScheduled = () => {
    if (callbackId !== null && "cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(callbackId);
    if (timerId !== null) clearTimeout(timerId);
  };
  const schedule = (run: () => void) => {
    if (stopped) return;
    if ("requestVideoFrameCallback" in video) callbackId = video.requestVideoFrameCallback(run);
    else timerId = setTimeout(run, Math.round(1_000 / desiredFps));
  };

  worker.onmessage = (event: MessageEvent<{ type: string; observation?: PoseFrameObservation; inferenceMs?: number }>) => {
    if (stopped) return;
    if (event.data.type === "error") {
      busy = false;
      desiredFps = 3;
      maximumDimension = 192;
      onUpdate({ status: "limited", timestampMs: runtimeTimestamp, inferenceMs: 0, processingFps: desiredFps, coverage: 0, points: recentFrames.at(-1)?.points ?? [], metrics: emptyMetrics() });
      return;
    }
    if (event.data.type !== "result" || !event.data.observation) return;
    busy = false;
    const observed = event.data.observation;
    const inferenceMs = event.data.inferenceMs ?? 0;
    latencyAverage = latencyAverage ? latencyAverage * 0.75 + inferenceMs * 0.25 : inferenceMs;
    if (latencyAverage > 1_000 / desiredFps * 0.9) {
      desiredFps = Math.max(3, desiredFps - 1);
      maximumDimension = 192;
    } else if (latencyAverage < 1_000 / desiredFps * 0.48) desiredFps = Math.min(constrained ? 6 : 7, desiredFps + 0.2);
    if (observed.usable) {
      recentFrames.push(observed.frame);
      if (recentFrames.length > 12) recentFrames.shift();
    }
    const stable = stabilizePoseFrames(recentFrames);
    const frame = stable.at(-1) ?? observed.frame;
    const points = poseLandmarkMap(frame);
    const movement = projectedMovementQuality(stable);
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
  };

  const processFrame = async () => {
    if (stopped) return;
    const now = performance.now();
    if (!busy && now - lastInferenceAt >= 1_000 / desiredFps && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      busy = true;
      lastInferenceAt = now;
      runtimeTimestamp = Math.max(runtimeTimestamp + 1, Math.round(now));
      try {
        const longest = Math.max(video.videoWidth, video.videoHeight) || maximumDimension;
        const scale = Math.min(1, maximumDimension / longest);
        const bitmap = await createImageBitmap(video, {
          resizeWidth: Math.max(1, Math.round(video.videoWidth * scale)),
          resizeHeight: Math.max(1, Math.round(video.videoHeight * scale)),
          resizeQuality: "low",
        });
        worker.postMessage({ type: "frame", bitmap, timestampMs: runtimeTimestamp }, [bitmap]);
      } catch { busy = false; }
    }
    schedule(() => void processFrame());
  };

  onUpdate({ status: "warming_up", timestampMs: 0, inferenceMs: 0, processingFps: desiredFps, coverage: 0, points: [], metrics: emptyMetrics() });
  schedule(() => void processFrame());
  return { stop: () => { stopped = true; cancelScheduled(); worker.terminate(); } };
}
