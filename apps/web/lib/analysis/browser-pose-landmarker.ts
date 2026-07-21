import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import type { OnDevicePoseEvidence } from "@sendsei/contracts";

import {
  buildPoseFrameObservation,
  selectAdaptivePoseTimestamps,
  SENDSEI_POSE_LANDMARK_NAMES,
  summarizePoseCoverage,
  type PoseFrameObservation,
} from "./pose-evidence";

export const BROWSER_POSE_ANALYZER_VERSION = "mediapipe-pose-lite-v1" as const;
export const POSE_MODEL_PATH = "/mediapipe/models/pose_landmarker_lite.task";
export const POSE_WASM_ROOT = "/mediapipe/wasm";
export type BrowserPoseAnalysis = OnDevicePoseEvidence;

export type BrowserPoseOptions = {
  sampleCount?: number;
  maximumSampleDimension?: number;
  minimumVisibility?: number;
  minimumUsableFrameRatio?: number;
  priorityTimestampsMs?: number[];
  startMs?: number;
  endMs?: number;
  signal?: AbortSignal;
};

const limitations = [
  "Landmarks are normalized 2D image observations; model z/world values are not uploaded.",
  "Occlusion and camera movement reduce coverage; missing or low-visibility landmarks are null.",
  "Stationary endpoints suggest candidate or ambiguous zones, never confirmed hold contact.",
];

function abstain(
  code: Extract<OnDevicePoseEvidence, { status: "abstained" }>["abstention"]["code"],
  message: string,
  durationMs: number | null,
  retryable = false,
): OnDevicePoseEvidence {
  return {
    status: "abstained",
    analyzer_version: BROWSER_POSE_ANALYZER_VERSION,
    model: "pose_landmarker_lite_float16",
    duration_ms: durationMs,
    limitations,
    abstention: { code, message, retryable },
  };
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: "loadedmetadata" | "seeked",
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Pose analysis was cancelled.", "AbortError"));
      return;
    }
    const done = (error?: Error) => {
      globalThis.clearTimeout(timer);
      video.removeEventListener(eventName, completed);
      video.removeEventListener("error", failed);
      signal?.removeEventListener("abort", cancelled);
      if (error) reject(error);
      else resolve();
    };
    const completed = () => done();
    const failed = () => done(new Error("The browser could not decode the video."));
    const cancelled = () => done(new DOMException("Pose analysis was cancelled.", "AbortError"));
    const timer = globalThis.setTimeout(
      () => done(new Error(`Video ${eventName} timed out.`)),
      timeoutMs,
    );
    video.addEventListener(eventName, completed, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal?.addEventListener("abort", cancelled, { once: true });
  });
}

async function loadMetadata(video: HTMLVideoElement, signal?: AbortSignal) {
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) return;
  await waitForVideoEvent(video, "loadedmetadata", 10_000, signal);
}

async function seekVideo(video: HTMLVideoElement, seconds: number, signal?: AbortSignal) {
  if (
    Math.abs(video.currentTime - seconds) < 0.005
    && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  ) return;
  const waiting = waitForVideoEvent(video, "seeked", 5_000, signal);
  video.currentTime = seconds;
  await waiting;
}

const yieldToPhone = () => new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));

let modelAvailability: Promise<boolean> | null = null;
let sharedLandmarker: Promise<PoseLandmarker> | null = null;
let runtimeClockMs = 0;
let analysisQueue: Promise<void> = Promise.resolve();

async function bundledModelAvailable(): Promise<boolean> {
  if (modelAvailability) return modelAvailability;
  modelAvailability = (async () => {
  try {
    const response = await fetch(POSE_MODEL_PATH, { method: "HEAD", cache: "force-cache" });
    return response.ok;
  } catch {
    return false;
  }
  })();
  return modelAvailability;
}

export { selectPoseSampleTimestamps } from "./pose-evidence";

async function getSharedLandmarker(): Promise<PoseLandmarker> {
  if (!sharedLandmarker) {
    sharedLandmarker = (async () => {
      const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
      const vision = await FilesetResolver.forVisionTasks(POSE_WASM_ROOT);
      return PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: POSE_MODEL_PATH, delegate: "CPU" },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputSegmentationMasks: false,
      });
    })().catch((error) => {
      sharedLandmarker = null;
      throw error;
    });
  }
  return sharedLandmarker;
}

async function analyzeBrowserPoseNow(
  media: Blob,
  options: BrowserPoseOptions = {},
): Promise<OnDevicePoseEvidence> {
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  const objectUrl = URL.createObjectURL(media);
  let landmarker: PoseLandmarker | null = null;
  let durationMs: number | null = null;
  const observations: PoseFrameObservation[] = [];

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = objectUrl;

  try {
    await loadMetadata(video, options.signal);
    const sourceDurationMs = Math.round(video.duration * 1000);
    const startMs = Math.min(sourceDurationMs, Math.max(0, Math.round(options.startMs ?? 0)));
    const endMs = Math.min(sourceDurationMs, Math.max(startMs, Math.round(options.endMs ?? sourceDurationMs)));
    durationMs = endMs - startMs;
    if (
      !Number.isFinite(video.duration)
      || video.duration <= 0
      || !video.videoWidth
      || !video.videoHeight
    ) {
      return abstain(
        "metadata_unavailable",
        "The browser could not read a usable duration and frame size.",
        null,
      );
    }
    if (!await bundledModelAvailable()) {
      return abstain("model_unavailable", "The bundled pose model is unavailable.", durationMs, true);
    }
    if (durationMs <= 0) {
      return abstain("metadata_unavailable", "The selected analysis window is empty.", null);
    }

    const maximumDimension = Math.round(
      Math.min(320, Math.max(128, options.maximumSampleDimension ?? 256)),
    );
    const scale = Math.min(1, maximumDimension / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      return abstain("runtime_unavailable", "Canvas processing is unavailable.", durationMs, true);
    }

    try {
      landmarker = await getSharedLandmarker();
    } catch (error) {
      return abstain(
        "runtime_unavailable",
        error instanceof Error ? error.message : "MediaPipe Pose Landmarker could not initialize.",
        durationMs,
        true,
      );
    }

    const navigatorHints = navigator as Navigator & { deviceMemory?: number };
    const constrainedDevice = (navigatorHints.hardwareConcurrency ?? 8) <= 4
      || (navigatorHints.deviceMemory ?? 8) <= 4;
    const automaticCount = Math.min(24, Math.max(8, Math.ceil(durationMs / 1000 * (constrainedDevice ? 0.8 : 1.25))));
    const timestamps = selectAdaptivePoseTimestamps(
      durationMs,
      options.sampleCount ?? automaticCount,
      options.priorityTimestampsMs,
    );
    const inferenceBaseMs = runtimeClockMs + 100;
    for (const timestampMs of timestamps) {
      if (options.signal?.aborted) {
        return abstain("analysis_aborted", "Pose analysis was cancelled.", durationMs, true);
      }
      await seekVideo(
        video,
        Math.min(video.duration - 0.001, Math.max(0, (startMs + timestampMs) / 1000)),
        options.signal,
      );
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      try {
        const result = landmarker.detectForVideo(canvas, inferenceBaseMs + timestampMs);
        observations.push(buildPoseFrameObservation(
          timestampMs,
          result.landmarks[0],
          options.minimumVisibility ?? 0.55,
        ));
        result.close();
      } catch (error) {
        return abstain(
          "runtime_unavailable",
          error instanceof Error ? error.message : "Pose inference failed.",
          durationMs,
          true,
        );
      }
      await yieldToPhone();
    }
    runtimeClockMs = inferenceBaseMs + durationMs;

    const coverage = summarizePoseCoverage(observations);
    const minimumRatio = Math.min(1, Math.max(0.1, options.minimumUsableFrameRatio ?? 0.3));
    const usableFrames = observations
      .filter((observation) => observation.usable)
      .map((observation) => observation.frame);
    if (usableFrames.length < 6 || coverage.usableFrameRatio < minimumRatio) {
      return abstain(
        "insufficient_pose",
        "Too few sampled frames contain enough visible climbing landmarks.",
        durationMs,
      );
    }
    return {
      status: "completed",
      analyzer_version: BROWSER_POSE_ANALYZER_VERSION,
      model: "pose_landmarker_lite_float16",
      coordinate_space: "normalized_display_upright",
      source_size: { width_px: video.videoWidth, height_px: video.videoHeight },
      duration_ms: durationMs,
      requested_sample_count: timestamps.length,
      usable_frame_count: usableFrames.length,
      coverage: coverage.coverage,
      landmark_names: [...SENDSEI_POSE_LANDMARK_NAMES],
      frames: usableFrames,
      limitations,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return abstain("analysis_aborted", "Pose analysis was cancelled.", durationMs, true);
    }
    return abstain(
      "media_decode_failed",
      error instanceof Error ? error.message : "The browser could not decode this video.",
      durationMs,
    );
  } finally {
    video.removeAttribute("src");
    video.load();
    canvas.width = 1;
    canvas.height = 1;
    URL.revokeObjectURL(objectUrl);
  }
}

/** Serializes access to one warm model instance to avoid duplicate WASM/model
 * memory on mobile while preserving MediaPipe VIDEO timestamps. */
export function analyzeBrowserPose(
  media: Blob,
  options: BrowserPoseOptions = {},
): Promise<OnDevicePoseEvidence> {
  const run = analysisQueue.then(() => analyzeBrowserPoseNow(media, options));
  analysisQueue = run.then(() => undefined, () => undefined);
  return run;
}
