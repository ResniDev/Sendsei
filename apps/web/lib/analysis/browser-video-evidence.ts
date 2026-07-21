import type {
  AbstainedVideoEvidence,
  OnDeviceVideoEvidence,
} from "@sendsei/contracts";
import {
  measureEvidenceFrame,
  selectBrowserSampleTimestamps,
  summarizeVideoEvidence,
  VIDEO_EVIDENCE_ANALYZER_VERSION,
  type RawEvidenceFrame,
} from "./video-evidence-signals";

export type { AbstainedVideoEvidence, OnDeviceVideoEvidence } from "@sendsei/contracts";

export type BrowserVideoEvidenceOptions = {
  sampleCount?: number;
  maximumSampleDimension?: number;
  startMs?: number;
  endMs?: number;
  signal?: AbortSignal;
};

const limitations = [
  "Motion energy measures pixel change and cannot separate climber movement from camera movement.",
  "No landmarks, body parts, hold contacts, or biomechanics are inferred on the phone.",
];

function abstain(
  code: AbstainedVideoEvidence["abstention"]["code"],
  message: string,
  durationMs: number | null,
  retryable: boolean,
): AbstainedVideoEvidence {
  return {
    status: "abstained",
    analyzerVersion: VIDEO_EVIDENCE_ANALYZER_VERSION,
    durationMs,
    limitations,
    abstention: { code, message, retryable },
  };
}

function waitForMetadata(video: HTMLVideoElement, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Analysis was cancelled.", "AbortError"));
      return;
    }
    const cleanups: Array<() => void> = [];
    const finish = (error?: Error) => {
      cleanups.forEach((cleanup) => cleanup());
      if (error) reject(error);
      else resolve();
    };
    const timer = globalThis.setTimeout(
      () => finish(new Error("Video metadata timed out.")),
      10_000,
    );
    const loaded = () => finish();
    const failed = () => finish(new Error("The browser could not decode this video."));
    const aborted = () => finish(new DOMException("Analysis was cancelled.", "AbortError"));
    video.addEventListener("loadedmetadata", loaded, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal?.addEventListener("abort", aborted, { once: true });
    cleanups.push(
      () => globalThis.clearTimeout(timer),
      () => video.removeEventListener("loadedmetadata", loaded),
      () => video.removeEventListener("error", failed),
      () => signal?.removeEventListener("abort", aborted),
    );
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) finish();
  });
}

function seek(video: HTMLVideoElement, seconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Analysis was cancelled.", "AbortError"));
      return;
    }
    const cleanups: Array<() => void> = [];
    const finish = (error?: Error) => {
      cleanups.forEach((cleanup) => cleanup());
      if (error) reject(error);
      else resolve();
    };
    const timer = globalThis.setTimeout(
      () => finish(new Error("Video frame seek timed out.")),
      5_000,
    );
    const seeked = () => finish();
    const failed = () => finish(new Error("A sampled video frame could not be decoded."));
    const aborted = () => finish(new DOMException("Analysis was cancelled.", "AbortError"));
    video.addEventListener("seeked", seeked, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal?.addEventListener("abort", aborted, { once: true });
    cleanups.push(
      () => globalThis.clearTimeout(timer),
      () => video.removeEventListener("seeked", seeked),
      () => video.removeEventListener("error", failed),
      () => signal?.removeEventListener("abort", aborted),
    );
    video.currentTime = seconds;
    if (
      Math.abs(video.currentTime - seconds) < 0.01
      && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) finish();
  });
}

export async function analyzeBrowserVideoEvidence(
  media: Blob,
  options: BrowserVideoEvidenceOptions = {},
): Promise<OnDeviceVideoEvidence> {
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  const objectUrl = URL.createObjectURL(media);
  let durationMs: number | null = null;

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = objectUrl;

  try {
    await waitForMetadata(video, options.signal);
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
        false,
      );
    }

    const maximumDimension = Math.round(
      Math.min(256, Math.max(96, options.maximumSampleDimension ?? 160)),
    );
    const scale = Math.min(1, maximumDimension / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!context) {
      return abstain("canvas_unavailable", "Canvas analysis is unavailable.", durationMs, true);
    }

    if (durationMs <= 0) {
      return abstain("metadata_unavailable", "The selected analysis window is empty.", null, false);
    }
    const automaticCount = Math.min(30, Math.max(12, Math.ceil(durationMs / 500)));
    const timestamps = selectBrowserSampleTimestamps(
      durationMs,
      options.sampleCount ?? automaticCount,
    );
    const frames: RawEvidenceFrame[] = [];
    for (const timestampMs of timestamps) {
      if (options.signal?.aborted) {
        return abstain("analysis_aborted", "Video analysis was cancelled.", durationMs, true);
      }
      await seek(
        video,
        Math.min(video.duration - 0.001, Math.max(0, (startMs + timestampMs) / 1000)),
        options.signal,
      );
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(measureEvidenceFrame(
        context.getImageData(0, 0, canvas.width, canvas.height),
        timestampMs,
      ));
    }

    if (frames.length < 2) {
      return abstain(
        "insufficient_frames",
        "Fewer than two frames could be sampled from this video.",
        durationMs,
        false,
      );
    }
    return summarizeVideoEvidence(
      durationMs,
      { width: canvas.width, height: canvas.height },
      frames,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return abstain("analysis_aborted", "Video analysis was cancelled.", durationMs, true);
    }
    return abstain(
      "media_decode_failed",
      error instanceof Error ? error.message : "The browser could not decode this video.",
      durationMs,
      false,
    );
  } finally {
    video.removeAttribute("src");
    video.load();
    canvas.width = 1;
    canvas.height = 1;
    URL.revokeObjectURL(objectUrl);
  }
}
