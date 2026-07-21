/// <reference lib="webworker" />

import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { buildPoseFrameObservation } from "./pose-evidence";

type InitMessage = { type: "init"; modelPath: string; wasmRoot: string };
type FrameMessage = { type: "frame"; bitmap: ImageBitmap; timestampMs: number };

let landmarker: PoseLandmarker | null = null;

self.onmessage = async (event: MessageEvent<InitMessage | FrameMessage>) => {
  const message = event.data;
  try {
    if (message.type === "init") {
      const vision = await FilesetResolver.forVisionTasks(message.wasmRoot);
      landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: message.modelPath, delegate: "CPU" },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
        outputSegmentationMasks: false,
      });
      self.postMessage({ type: "ready" });
      return;
    }
    if (!landmarker) throw new Error("Pose worker is not initialized.");
    const started = performance.now();
    const result = landmarker.detectForVideo(message.bitmap, message.timestampMs);
    const observation = buildPoseFrameObservation(message.timestampMs, result.landmarks[0], 0.5);
    result.close();
    message.bitmap.close();
    self.postMessage({ type: "result", observation, inferenceMs: performance.now() - started });
  } catch (error) {
    if (message.type === "frame") message.bitmap.close();
    self.postMessage({ type: "error", message: error instanceof Error ? error.message : "Pose inference failed." });
  }
};
