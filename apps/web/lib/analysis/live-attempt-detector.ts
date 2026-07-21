import type { LiveClimbingUpdate } from "./live-climbing-analyzer";

export type LiveAttemptPhase = "waiting" | "climbing" | "possible_fall" | "finished";
export type LiveAttemptDetection = { phase: LiveAttemptPhase; reason?: "fall" };

/** A conservative attempt-end hint. Server CV remains authoritative. */
export function createLiveAttemptDetector() {
  let phase: LiveAttemptPhase = "waiting";
  let establishedSinceMs: number | null = null;
  let possibleFallSinceMs: number | null = null;
  const centers: Array<{ timeMs: number; y: number }> = [];

  const reset = () => {
    phase = "waiting";
    establishedSinceMs = null;
    possibleFallSinceMs = null;
    centers.length = 0;
  };

  const observe = (update: LiveClimbingUpdate, contactCount: number): LiveAttemptDetection => {
    const nowMs = update.timestampMs;
    const center = update.metrics.projectedCenter;
    if (center && update.coverage >= 0.4) {
      centers.push({ timeMs: nowMs, y: center.y });
      while (centers.length && nowMs - centers[0].timeMs > 1_500) centers.shift();
    }

    if (phase === "waiting") {
      if (contactCount >= 2 && update.status === "tracking") {
        establishedSinceMs ??= nowMs;
        if (nowMs - establishedSinceMs >= 650) phase = "climbing";
      } else establishedSinceMs = null;
      return { phase };
    }
    if (phase === "finished") return { phase, reason: "fall" };

    const olderCenter = centers.find((sample) => nowMs - sample.timeMs >= 350);
    const rapidDrop = Boolean(center && olderCenter && center.y - olderCenter.y >= 0.14);
    if (phase === "climbing" && rapidDrop && contactCount === 0) {
      phase = "possible_fall";
      possibleFallSinceMs = nowMs;
      return { phase };
    }
    if (phase === "possible_fall") {
      if (contactCount > 0 || (center && olderCenter && center.y - olderCenter.y < 0.05)) {
        phase = "climbing";
        possibleFallSinceMs = null;
      } else if (possibleFallSinceMs !== null && nowMs - possibleFallSinceMs >= 1_200) {
        phase = "finished";
        return { phase, reason: "fall" };
      }
    }
    return { phase };
  };

  return { observe, reset };
}
