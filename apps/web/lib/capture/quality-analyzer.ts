import type { CaptureQualityReport } from "@sendsei/contracts";

export type FrameMeasurements = {
  brightness: number;
  darkPixelRatio: number;
  blownPixelRatio: number;
  detail: number;
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const rounded = (value: number) => Math.round(clamp(value) * 1000) / 1000;

export function measureImageData(image: ImageData): FrameMeasurements {
  const { data, width, height } = image;
  const luminance = new Uint8Array(width * height);
  let total = 0;
  let dark = 0;
  let blown = 0;

  for (let pixel = 0, offset = 0; offset < data.length; pixel += 1, offset += 4) {
    const value = Math.round((data[offset] * 54 + data[offset + 1] * 183 + data[offset + 2] * 19) / 256);
    luminance[pixel] = value;
    total += value;
    if (value < 36) dark += 1;
    if (value > 238) blown += 1;
  }

  let edgeTotal = 0;
  let edgeCount = 0;
  for (let y = 1; y < height; y += 1) {
    for (let x = 1; x < width; x += 1) {
      const position = y * width + x;
      edgeTotal += Math.abs(luminance[position] - luminance[position - 1]);
      edgeTotal += Math.abs(luminance[position] - luminance[position - width]);
      edgeCount += 2;
    }
  }

  const pixels = Math.max(1, width * height);
  return {
    brightness: total / pixels / 255,
    darkPixelRatio: dark / pixels,
    blownPixelRatio: blown / pixels,
    detail: clamp((edgeTotal / Math.max(1, edgeCount) / 255) * 9),
  };
}

export function summarizeFrameMeasurements(
  frames: FrameMeasurements[],
  analyzedAt = new Date().toISOString(),
): CaptureQualityReport {
  if (frames.length === 0) throw new Error("At least one sampled frame is required.");

  const average = (pick: (frame: FrameMeasurements) => number) =>
    frames.reduce((total, frame) => total + pick(frame), 0) / frames.length;
  const meanBrightness = average((frame) => frame.brightness);
  const darkFrameRatio = frames.filter((frame) => frame.brightness < 0.2 || frame.darkPixelRatio > 0.62).length / frames.length;
  const blownFrameRatio = frames.filter((frame) => frame.brightness > 0.88 || frame.blownPixelRatio > 0.45).length / frames.length;
  const detailScore = average((frame) => frame.detail);
  const warnings: string[] = [];

  if (darkFrameRatio >= 0.34 || meanBrightness < 0.24) warnings.push("The wall looks dark. Add light or move the phone out of deep shadow.");
  if (blownFrameRatio >= 0.34 || meanBrightness > 0.84) warnings.push("Bright areas are losing detail. Avoid pointing into a light or window.");
  if (detailScore < 0.24) warnings.push("The clip looks soft or blurry. Clean the lens and keep the phone still.");

  const poor = darkFrameRatio >= 0.67 || blownFrameRatio >= 0.67 || detailScore < 0.12;
  return {
    analyzer_version: "phone-frame-v1",
    analyzed_at: analyzedAt,
    sample_count: frames.length,
    mean_brightness: rounded(meanBrightness),
    dark_frame_ratio: rounded(darkFrameRatio),
    blown_frame_ratio: rounded(blownFrameRatio),
    detail_score: rounded(detailScore),
    rating: poor ? "poor" : warnings.length ? "check" : "good",
    warnings,
  };
}

function waitForVideo(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("video load timeout")), 10_000);
    const finish = () => {
      window.clearTimeout(timer);
      resolve();
    };
    video.addEventListener("loadeddata", finish, { once: true });
    video.addEventListener("error", () => {
      window.clearTimeout(timer);
      reject(new Error("video unavailable"));
    }, { once: true });
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) finish();
  });
}

function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("video seek timeout")), 5000);
    const finish = () => {
      window.clearTimeout(timer);
      resolve();
    };
    video.addEventListener("seeked", finish, { once: true });
    video.currentTime = time;
    if (Math.abs(video.currentTime - time) < 0.02 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) finish();
  });
}

export async function analyzeVideoQuality(
  previewUrl: string,
  sampleCount = 6,
  window?: { startMs: number; endMs: number },
): Promise<CaptureQualityReport> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = previewUrl;
  await waitForVideo(video);

  if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) {
    throw new Error("video metadata unavailable");
  }

  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = Math.max(108, Math.round(canvas.width * video.videoHeight / video.videoWidth));
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw new Error("canvas unavailable");

  const frames: FrameMeasurements[] = [];
  const sourceDurationMs = Math.round(video.duration * 1000);
  const startMs = Math.min(sourceDurationMs, Math.max(0, Math.round(window?.startMs ?? 0)));
  const endMs = Math.min(sourceDurationMs, Math.max(startMs, Math.round(window?.endMs ?? sourceDurationMs)));
  const selectedDurationMs = endMs - startMs;
  if (selectedDurationMs <= 0) throw new Error("analysis window is empty");
  for (let index = 0; index < sampleCount; index += 1) {
    const position = sampleCount === 1 ? 0.5 : 0.08 + (index / (sampleCount - 1)) * 0.84;
    await seekVideo(video, Math.min(video.duration - 0.01, Math.max(0, (startMs + selectedDurationMs * position) / 1000)));
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    frames.push(measureImageData(context.getImageData(0, 0, canvas.width, canvas.height)));
  }

  video.removeAttribute("src");
  video.load();
  canvas.width = 1;
  canvas.height = 1;
  return summarizeFrameMeasurements(frames);
}
