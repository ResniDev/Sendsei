import type { ConfirmedRouteHold, OnDevicePoseEvidence, RouteColorSelection } from "@sendsei/contracts";

export const ROUTE_COLOR_ANALYZER_VERSION = "browser-route-color-v1" as const;

export type Oklab = [number, number, number];

export type RouteColorSwatch = {
  displayHex: string;
  oklab: Oklab;
  coverage: number;
};

export type RouteColorScan = {
  previewDataUrl: string;
  swatches: RouteColorSwatch[];
  sampledFrameCount: number;
};

const clamp = (value: number, minimum = 0, maximum = 1) => Math.min(maximum, Math.max(minimum, value));
const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

function linear(value: number) {
  const normalized = value / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

export function rgbToOklab(red: number, green: number, blue: number): Oklab {
  const r = linear(red);
  const g = linear(green);
  const b = linear(blue);
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const lRoot = Math.cbrt(l);
  const mRoot = Math.cbrt(m);
  const sRoot = Math.cbrt(s);
  return [
    round(0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot),
    round(1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot),
    round(0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot),
  ];
}

export function oklabDistance(first: Oklab, second: Oklab): number {
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
}

function rgbHex(red: number, green: number, blue: number) {
  return `#${[red, green, blue].map((value) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
}

type ColorBucket = { count: number; red: number; green: number; blue: number; lab: Oklab };

export function extractRouteColorSwatches(frames: ImageData[], maximum = 8): RouteColorSwatch[] {
  const buckets = new Map<string, ColorBucket>();
  let sampled = 0;
  frames.forEach((frame) => {
    const step = Math.max(1, Math.round(Math.sqrt(frame.width * frame.height / 18_000)));
    for (let y = 0; y < frame.height; y += step) {
      for (let x = 0; x < frame.width; x += step) {
        const offset = (y * frame.width + x) * 4;
        const red = frame.data[offset];
        const green = frame.data[offset + 1];
        const blue = frame.data[offset + 2];
        const lab = rgbToOklab(red, green, blue);
        const chroma = Math.hypot(lab[1], lab[2]);
        if (chroma < 0.055 || lab[0] < 0.18 || lab[0] > 0.96) continue;
        sampled += 1;
        const key = `${Math.round(lab[0] * 8)}:${Math.round(lab[1] * 18)}:${Math.round(lab[2] * 18)}`;
        const bucket = buckets.get(key);
        if (bucket) {
          bucket.count += 1;
          bucket.red += red;
          bucket.green += green;
          bucket.blue += blue;
        } else {
          buckets.set(key, { count: 1, red, green, blue, lab });
        }
      }
    }
  });
  const selected: RouteColorSwatch[] = [];
  [...buckets.values()].sort((left, right) => right.count - left.count).forEach((bucket) => {
    if (selected.length >= maximum) return;
    const red = bucket.red / bucket.count;
    const green = bucket.green / bucket.count;
    const blue = bucket.blue / bucket.count;
    const oklab = rgbToOklab(red, green, blue);
    if (selected.some((item) => oklabDistance(item.oklab, oklab) < 0.075)) return;
    selected.push({ displayHex: rgbHex(red, green, blue), oklab, coverage: round(bucket.count / Math.max(1, sampled)) });
  });
  return selected;
}

type ExcludedRect = { left: number; top: number; right: number; bottom: number } | null;
type SampledFrames = { frames: ImageData[]; timestamps: number[]; previewDataUrl: string };

const sampledFramesCache = new WeakMap<Blob, Promise<SampledFrames>>();
const targetDistanceCache = new WeakMap<Blob, Map<string, Promise<Uint16Array[]>>>();

async function cachedTargetDistances(media: Blob, target: Oklab): Promise<Uint16Array[]> {
  let targets = targetDistanceCache.get(media);
  if (!targets) {
    targets = new Map();
    targetDistanceCache.set(media, targets);
  }
  const key = target.map((value) => value.toFixed(5)).join(":");
  let cached = targets.get(key);
  if (!cached) {
    cached = sampleFrames(media).then(async ({ frames }) => {
      const planes: Uint16Array[] = [];
      for (const frame of frames) {
        const distances = new Uint16Array(frame.width * frame.height);
        for (let pixel = 0, offset = 0; pixel < distances.length; pixel += 1, offset += 4) {
          const lab = rgbToOklab(frame.data[offset], frame.data[offset + 1], frame.data[offset + 2]);
          distances[pixel] = Math.hypot(lab[1], lab[2]) < 0.04
            ? 65_535
            : Math.min(65_534, Math.round(oklabDistance(lab, target) * 10_000));
        }
        planes.push(distances);
        await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
      }
      return planes;
    });
    targets.set(key, cached);
  }
  return cached;
}

function stableMaskFromDistances(
  distances: Uint16Array[],
  width: number,
  height: number,
  tolerance: number,
  excluded: ExcludedRect[] = [],
): Uint8Array {
  const hits = new Uint8Array(width * height);
  const threshold = Math.round(tolerance * 10_000);
  distances.forEach((plane, frameIndex) => {
    const rectangle = excluded[frameIndex];
    for (let pixel = 0; pixel < hits.length; pixel += 1) {
      if (plane[pixel] > threshold) continue;
      if (rectangle) {
        const x = pixel % width / width;
        const y = Math.floor(pixel / width) / height;
        if (x >= rectangle.left && x <= rectangle.right && y >= rectangle.top && y <= rectangle.bottom) continue;
      }
      hits[pixel] += 1;
    }
  });
  const required = Math.max(1, Math.ceil(distances.length * 0.34));
  const mask = new Uint8Array(width * height);
  for (let index = 0; index < mask.length; index += 1) {
    if (hits[index] < required) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    let neighbors = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nextX = x + dx;
      const nextY = y + dy;
      if (nextX >= 0 && nextX < width && nextY >= 0 && nextY < height && hits[nextY * width + nextX] >= required) neighbors += 1;
    }
    if (neighbors >= 3) mask[index] = 1;
  }
  return mask;
}

export function componentsToRouteHolds(
  mask: Uint8Array,
  width: number,
  height: number,
  color: RouteColorSelection,
): ConfirmedRouteHold[] {
  const visited = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const components: Array<{ minX: number; minY: number; maxX: number; maxY: number; size: number }> = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || visited[start]) continue;
    queue[0] = start;
    let queueLength = 1;
    visited[start] = 1;
    let cursor = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    while (cursor < queueLength) {
      const current = queue[cursor++];
      const x = current % width;
      const y = Math.floor(current / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        if (!dx && !dy) continue;
        const nextX = x + dx;
        const nextY = y + dy;
        const next = nextY * width + nextX;
        if (nextX >= 0 && nextX < width && nextY >= 0 && nextY < height && mask[next] && !visited[next]) {
          visited[next] = 1;
          queue[queueLength++] = next;
        }
      }
    }
    const boxArea = (maxX - minX + 1) * (maxY - minY + 1);
    if (queueLength >= Math.max(6, width * height * 0.00025) && boxArea <= width * height * 0.2) {
      components.push({ minX, minY, maxX, maxY, size: queueLength });
    }
  }
  return components.sort((left, right) => right.maxY - left.maxY || left.minX - right.minX).slice(0, 80).map((component, index) => ({
    id: `C${String(index + 1).padStart(2, "0")}`,
    polygon: [
      [round(component.minX / width), round(component.minY / height)],
      [round((component.maxX + 1) / width), round(component.minY / height)],
      [round((component.maxX + 1) / width), round((component.maxY + 1) / height)],
      [round(component.minX / width), round((component.maxY + 1) / height)],
    ],
    membership: "target_color",
    confidence: round(clamp(0.55 + component.size / Math.max(1, (component.maxX - component.minX + 1) * (component.maxY - component.minY + 1)) * 0.4)),
    role: "unknown",
    color: { display_hex: color.display_hex, oklab: color.value, distance: 0 },
  }));
}

function waitFor(video: HTMLVideoElement, event: "loadedmetadata" | "seeked") {
  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error(`Video ${event} timed out.`)), 8_000);
    const done = () => { globalThis.clearTimeout(timer); resolve(); };
    video.addEventListener(event, done, { once: true });
    video.addEventListener("error", () => { globalThis.clearTimeout(timer); reject(new Error("Video could not be decoded.")); }, { once: true });
    if (event === "loadedmetadata" && video.readyState >= HTMLMediaElement.HAVE_METADATA) done();
  });
}

async function decodeSampleFrames(media: Blob, count = 6): Promise<SampledFrames> {
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  const url = URL.createObjectURL(media);
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await waitFor(video, "loadedmetadata");
    const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!context) throw new Error("Canvas processing is unavailable.");
    const frames: ImageData[] = [];
    const timestamps: number[] = [];
    let previewDataUrl = "";
    for (let index = 0; index < count; index += 1) {
      const fraction = count === 1 ? 0.5 : 0.05 + index / (count - 1) * 0.9;
      const seeked = waitFor(video, "seeked");
      video.currentTime = Math.min(video.duration - 0.001, Math.max(0, video.duration * fraction));
      await seeked;
      timestamps.push(Math.round(video.currentTime * 1000));
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(context.getImageData(0, 0, canvas.width, canvas.height));
      if (index === 0) previewDataUrl = canvas.toDataURL("image/jpeg", 0.82);
      await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
    }
    return { frames, timestamps, previewDataUrl };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function sampleFrames(media: Blob): Promise<SampledFrames> {
  let cached = sampledFramesCache.get(media);
  if (!cached) {
    cached = decodeSampleFrames(media).catch((error) => {
      sampledFramesCache.delete(media);
      throw error;
    });
    sampledFramesCache.set(media, cached);
  }
  return cached;
}

export async function scanRouteColors(media: Blob): Promise<RouteColorScan> {
  const { frames, previewDataUrl } = await sampleFrames(media);
  return { previewDataUrl, swatches: extractRouteColorSwatches(frames), sampledFrameCount: frames.length };
}

function poseExclusions(pose: OnDevicePoseEvidence | undefined, timestamps: number[]): ExcludedRect[] {
  if (pose?.status !== "completed") return [];
  return timestamps.map((timestamp) => {
    const frame = pose.frames.reduce<typeof pose.frames[number] | null>((nearest, candidate) =>
      !nearest || Math.abs(candidate.time_ms - timestamp) < Math.abs(nearest.time_ms - timestamp) ? candidate : nearest, null);
    const points = frame?.points.filter((point): point is NonNullable<typeof point> => point !== null) ?? [];
    if (points.length < 5) return null;
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const padding = 0.045;
    return {
      left: clamp(Math.min(...xs) - padding),
      top: clamp(Math.min(...ys) - padding),
      right: clamp(Math.max(...xs) + padding),
      bottom: clamp(Math.max(...ys) + padding),
    };
  });
}

export async function detectRouteHolds(media: Blob, color: RouteColorSelection, pose?: OnDevicePoseEvidence): Promise<{ holds: ConfirmedRouteHold[]; previewDataUrl: string }> {
  const { frames, timestamps, previewDataUrl } = await sampleFrames(media);
  const distances = await cachedTargetDistances(media, color.value);
  const mask = stableMaskFromDistances(
    distances,
    frames[0].width,
    frames[0].height,
    color.tolerance,
    poseExclusions(pose, timestamps),
  );
  return { holds: componentsToRouteHolds(mask, frames[0].width, frames[0].height, color), previewDataUrl };
}

export function routeMapAlignment(first: ConfirmedRouteHold[], second: ConfirmedRouteHold[]): number {
  if (!first.length || !second.length) return 0;
  const center = (hold: ConfirmedRouteHold) => ({
    x: hold.polygon.reduce((sum, point) => sum + point[0], 0) / hold.polygon.length,
    y: hold.polygon.reduce((sum, point) => sum + point[1], 0) / hold.polygon.length,
  });
  const matched = first.filter((hold) => {
    const point = center(hold);
    return second.some((candidate) => {
      const other = center(candidate);
      return Math.hypot(point.x - other.x, point.y - other.y) <= 0.065;
    });
  }).length;
  return round(matched / Math.max(first.length, second.length));
}
