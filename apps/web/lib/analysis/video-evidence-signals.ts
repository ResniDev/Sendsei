import type {
  CompletedVideoEvidence,
  MotionTimelinePoint,
  ObservedMotionPhase,
} from "@sendsei/contracts";

export type { CompletedVideoEvidence, MotionTimelinePoint, ObservedMotionPhase } from "@sendsei/contracts";

export const VIDEO_EVIDENCE_ANALYZER_VERSION = "browser-video-evidence-v1" as const;

export type RawEvidenceFrame = {
  timestampMs: number;
  brightness: number;
  sharpness: number;
  luminance: Uint8Array;
};

type ImagePixels = Pick<ImageData, "data" | "width" | "height">;

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));
const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

function quantile(values: number[], position: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = (sorted.length - 1) * clamp(position, 0, 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function mean(values: number[]): number {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : 0;
}

export function selectBrowserSampleTimestamps(durationMs: number, sampleCount: number): number[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return [];
  const count = Math.round(Math.min(36, Math.max(2, sampleCount)));
  return Array.from(
    { length: count },
    (_, index) => Math.round(((2 * index + 1) * durationMs) / (2 * count)),
  );
}

export function measureEvidenceFrame(
  image: ImagePixels,
  timestampMs: number,
): RawEvidenceFrame {
  const pixelCount = image.width * image.height;
  if (pixelCount <= 0 || image.data.length < pixelCount * 4) {
    throw new Error("Frame pixels are unavailable.");
  }

  const luminance = new Uint8Array(pixelCount);
  let luminanceTotal = 0;
  for (let pixel = 0, offset = 0; pixel < pixelCount; pixel += 1, offset += 4) {
    const value = Math.round(
      (image.data[offset] * 54 + image.data[offset + 1] * 183 + image.data[offset + 2] * 19)
        / 256,
    );
    luminance[pixel] = value;
    luminanceTotal += value;
  }

  let edgeTotal = 0;
  let edgeCount = 0;
  for (let y = 1; y < image.height; y += 1) {
    for (let x = 1; x < image.width; x += 1) {
      const index = y * image.width + x;
      edgeTotal += Math.abs(luminance[index] - luminance[index - 1]);
      edgeTotal += Math.abs(luminance[index] - luminance[index - image.width]);
      edgeCount += 2;
    }
  }

  return {
    timestampMs,
    brightness: round(luminanceTotal / pixelCount / 255),
    sharpness: round(edgeTotal / Math.max(1, edgeCount) / 255),
    luminance,
  };
}

/** Pixel-change energy with global exposure shifts removed. This is not body tracking. */
export function motionEnergy(previous: RawEvidenceFrame, current: RawEvidenceFrame): number {
  if (previous.luminance.length !== current.luminance.length || !current.luminance.length) {
    throw new Error("Sampled frames must have matching, non-empty dimensions.");
  }
  let previousTotal = 0;
  let currentTotal = 0;
  for (let index = 0; index < current.luminance.length; index += 1) {
    previousTotal += previous.luminance[index];
    currentTotal += current.luminance[index];
  }
  const previousMean = previousTotal / previous.luminance.length;
  const currentMean = currentTotal / current.luminance.length;
  const exposureDelta = currentMean - previousMean;
  let difference = 0;
  for (let index = 0; index < current.luminance.length; index += 1) {
    difference += Math.abs(
      current.luminance[index] - previous.luminance[index] - exposureDelta,
    );
  }
  return round(clamp(difference / current.luminance.length / 255, 0, 1));
}

function smoothMotion(energies: number[]): number[] {
  return energies.map((energy, index) => {
    const window = energies.slice(Math.max(0, index - 1), Math.min(energies.length, index + 2));
    return quantile(window, 0.5) || energy;
  });
}

function movementThreshold(energies: number[]): number {
  const lower = quantile(energies, 0.25);
  const upper = quantile(energies, 0.75);
  if (upper - lower < 0.005) {
    return round(upper <= 0.02 ? 0.02 : clamp(upper * 0.9, 0.02, 0.3));
  }
  return round(clamp(lower + (upper - lower) * 0.45, 0.02, 0.3));
}

function removeSingleSampleIslands(states: Array<"movement" | "stall">) {
  const stable = [...states];
  for (let index = 1; index < states.length - 1; index += 1) {
    if (states[index - 1] === states[index + 1] && states[index] !== states[index - 1]) {
      stable[index] = states[index - 1];
    }
  }
  return stable;
}

export function summarizeVideoEvidence(
  durationMs: number,
  sampledFrameSize: { width: number; height: number },
  frames: RawEvidenceFrame[],
): CompletedVideoEvidence {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error("A positive decoded duration is required.");
  }
  if (frames.length < 2) throw new Error("At least two decoded frames are required.");
  if (frames.some((frame, index) => (
    frame.timestampMs < 0
    || frame.timestampMs > durationMs
    || (index > 0 && frame.timestampMs <= frames[index - 1].timestampMs)
  ))) {
    throw new Error("Frame timestamps must be unique, ordered, and within the clip.");
  }

  const rawEnergies = frames.slice(1).map((frame, index) => motionEnergy(frames[index], frame));
  const smoothed = smoothMotion(rawEnergies);
  const threshold = movementThreshold(smoothed);
  const measuredStates = smoothed.map((energy) => (
    energy >= threshold ? "movement" as const : "stall" as const
  ));
  const states = removeSingleSampleIslands([
    measuredStates[0],
    ...measuredStates,
  ]);

  const timeline = frames.map((frame, index): MotionTimelinePoint => ({
    timestampMs: frame.timestampMs,
    energy: index === 0 ? null : smoothed[index - 1],
    state: states[index],
  }));

  const phases: ObservedMotionPhase[] = [];
  let phaseStart = 0;
  let phaseState = timeline[0].state;
  let phaseIndex = 0;
  for (let index = 1; index <= timeline.length; index += 1) {
    const nextState = timeline[index]?.state;
    if (index < timeline.length && nextState === phaseState) continue;
    const phaseEnd = index === timeline.length
      ? Math.round(durationMs)
      : Math.round((timeline[index - 1].timestampMs + timeline[index].timestampMs) / 2);
    const points = timeline.slice(phaseIndex, index)
      .map((point) => point.energy)
      .filter((energy): energy is number => energy !== null);
    const ordinal = phases.filter((phase) => phase.kind === phaseState).length + 1;
    phases.push({
      phaseId: `observed_${phaseState}_${String(ordinal).padStart(2, "0")}`,
      kind: phaseState,
      startMs: phaseStart,
      endMs: phaseEnd,
      meanMotionEnergy: round(mean(points)),
    });
    phaseStart = phaseEnd;
    phaseState = nextState ?? phaseState;
    phaseIndex = index;
  }

  const motionPoints = timeline.filter(
    (point): point is MotionTimelinePoint & { energy: number } => point.energy !== null,
  );
  const peak = motionPoints.reduce<(typeof motionPoints)[number] | null>(
    (best, point) => !best || point.energy > best.energy ? point : best,
    null,
  );
  const movement = phases.find((phase) => phase.kind === "movement");
  const stalls = phases.filter((phase) => phase.kind === "stall");
  const longestStall = stalls.reduce<ObservedMotionPhase | null>(
    (best, phase) => !best || phase.endMs - phase.startMs > best.endMs - best.startMs
      ? phase
      : best,
    null,
  );
  const brightness = frames.map((frame) => frame.brightness);
  const sharpness = frames.map((frame) => frame.sharpness);

  return {
    status: "completed",
    analyzerVersion: VIDEO_EVIDENCE_ANALYZER_VERSION,
    durationMs: Math.round(durationMs),
    sampleCount: frames.length,
    sampledFrameSize,
    brightness: {
      mean: round(mean(brightness)),
      minimum: Math.min(...brightness),
      maximum: Math.max(...brightness),
    },
    sharpness: {
      mean: round(mean(sharpness)),
      minimum: Math.min(...sharpness),
      maximum: Math.max(...sharpness),
    },
    movementThreshold: threshold,
    motionTimeline: timeline,
    phases,
    keyMoments: {
      firstMovementMs: movement?.startMs ?? null,
      peakMotionMs: peak && peak.energy >= threshold ? peak.timestampMs : null,
      longestStall: longestStall
        ? { startMs: longestStall.startMs, endMs: longestStall.endMs }
        : null,
    },
    limitations: [
      "Motion energy measures pixel change and cannot separate climber movement from camera movement.",
      "Movement and stall windows are signal-based candidates, not pose or hold-contact events.",
    ],
  };
}
