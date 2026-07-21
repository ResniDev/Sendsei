export type PhaseWindow = {
  phase_id: string;
  start_ms: number;
  end_ms: number;
};

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function alignedTime(
  sourceTimeMs: number,
  sourceDurationMs: number,
  targetDurationMs: number,
  sourcePhases: PhaseWindow[],
  targetPhases: PhaseWindow[],
): number {
  const source = sourcePhases.find((phase) => sourceTimeMs >= phase.start_ms && sourceTimeMs < phase.end_ms)
    ?? sourcePhases.at(-1);
  const target = source && targetPhases.find((phase) => phase.phase_id === source.phase_id);

  if (source && target && source.end_ms > source.start_ms && target.end_ms > target.start_ms) {
    const phaseProgress = clamp((sourceTimeMs - source.start_ms) / (source.end_ms - source.start_ms), 0, 1);
    return Math.round(target.start_ms + phaseProgress * (target.end_ms - target.start_ms));
  }

  if (sourceDurationMs <= 0 || targetDurationMs <= 0) return 0;
  return Math.round(clamp(sourceTimeMs / sourceDurationMs, 0, 1) * targetDurationMs);
}
