import type {
  Attempt,
  AttemptKind,
  Contact,
  CvEvidence,
  EvidenceFrame,
  KeyMoment,
  Metric,
  Phase,
  PhaseFlag,
} from "@sendsei/contracts";

/** Pure helpers for the review screen. No React, no fetching — easy to reason about. */

export function formatTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/* -------------------------------------------------------------------------- */
/* Media URLs                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Rewrite a worker-issued media URL to our same-origin proxy.
 *
 * The worker bakes its own public hostname into every `video_url` and
 * `image_url` at analysis time, so a restarted tunnel would otherwise leave
 * completed jobs pointing at a dead host. We keep only the artefact path and
 * let the proxy resolve the host per request.
 *
 * Returns null when there is nothing to show (the sample fixture ships empty
 * strings), so callers can render an honest placeholder instead of a broken
 * <img>.
 */
export function mediaUrl(jobId: string | null, rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  // The baked demo ships its media as static files under /demo/, already
  // same-origin — there is no job and nothing to proxy.
  if (rawUrl.startsWith("/")) return rawUrl;
  if (!jobId) return null;
  const match = /\/v1\/analysis\/jobs\/[^/]+\/(videos\/[^/?#]+|frames\/[^/?#]+)/.exec(rawUrl);
  if (!match) return null;
  return `/api/analysis/jobs/${encodeURIComponent(jobId)}/media/${match[1]}`;
}

/* -------------------------------------------------------------------------- */
/* Phase lookup                                                               */
/* -------------------------------------------------------------------------- */

export interface PhaseIndex {
  phases: Phase[];
  starts: number[];
  holdsByPhase: Map<string, Set<string>>;
  contactsByPhase: Map<string, Contact[]>;
}

export function buildPhaseIndex(phases: Phase[]): PhaseIndex {
  const holdsByPhase = new Map<string, Set<string>>();
  const contactsByPhase = new Map<string, Contact[]>();
  for (const phase of phases) {
    holdsByPhase.set(phase.phase_id, new Set(phase.contacts.map((c) => c.hold_id)));
    contactsByPhase.set(phase.phase_id, phase.contacts);
  }
  return {
    phases,
    starts: phases.map((p) => p.start_ms),
    holdsByPhase,
    contactsByPhase,
  };
}

/** Binary search — this runs on every animation frame, so no linear scan. */
export function phaseAt(index: PhaseIndex, timeMs: number): Phase | null {
  const { phases, starts } = index;
  if (phases.length === 0) return null;
  let lo = 0;
  let hi = starts.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= timeMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return phases[found];
}

/**
 * Contacts live on the phase, not on individual frames — the pipeline emits no
 * per-frame contact record. "Active at time T" therefore means "the contacts of
 * the phase containing T", and we must not imply finer resolution than that.
 */
export function contactsAt(index: PhaseIndex, timeMs: number): Contact[] {
  const phase = phaseAt(index, timeMs);
  return phase ? index.contactsByPhase.get(phase.phase_id) ?? [] : [];
}

/* -------------------------------------------------------------------------- */
/* Flags, moments, metrics, frames                                            */
/* -------------------------------------------------------------------------- */

export function flagsOf(attempt: Attempt): PhaseFlag[] {
  return attempt.phases.flatMap((phase) => phase.flags ?? []);
}

export function keyMomentsOf(attempt: Attempt): KeyMoment[] {
  return attempt.key_moments ?? [];
}

/** Where the timeline should stop: analysis end if the clip was truncated. */
export function analysisSpan(attempt: Attempt): number {
  return attempt.analysis_end_ms ?? attempt.duration_ms;
}

export function metricsById(evidence: CvEvidence): Map<string, Metric> {
  const map = new Map<string, Metric>();
  for (const attempt of Object.values(evidence.attempts)) {
    for (const phase of attempt.phases) {
      for (const metric of phase.metrics) map.set(metric.id, metric);
    }
  }
  return map;
}

export function framesFor(evidence: CvEvidence, attempt: AttemptKind): EvidenceFrame[] {
  return evidence.evidence_frames
    .filter((frame) => frame.attempt === attempt)
    .sort((a, b) => a.time_ms - b.time_ms);
}

/** Closest frame to a moment: prefer the same phase, fall back to nearest in time. */
export function nearestFrame(
  frames: EvidenceFrame[],
  phaseId: string | null,
  timeMs: number,
): EvidenceFrame | null {
  if (frames.length === 0) return null;
  const pool = phaseId ? frames.filter((f) => f.phase_id === phaseId) : [];
  const search = pool.length > 0 ? pool : frames;
  return search.reduce((best, frame) =>
    Math.abs(frame.time_ms - timeMs) < Math.abs(best.time_ms - timeMs) ? frame : best,
  );
}

/* -------------------------------------------------------------------------- */
/* Cross-attempt time mapping                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Map a timestamp from one attempt onto the other by matching phase IDs.
 *
 * Deliberately NOT a duration-ratio rescale: stretching one clip onto another
 * silently invents an alignment and makes a slow attempt look like a fast one
 * that started late. Here, time inside phase P maps to the same fractional
 * offset inside the other attempt's phase P, and we return null when the phase
 * has no counterpart — the caller then leaves the two clips independent and
 * says so rather than guessing.
 */
export function mapTimeAcrossAttempts(
  from: PhaseIndex,
  to: PhaseIndex,
  timeMs: number,
): number | null {
  const phase = phaseAt(from, timeMs);
  if (!phase) return null;
  const counterpart = to.phases.find((p) => p.phase_id === phase.phase_id);
  if (!counterpart) return null;
  const span = phase.end_ms - phase.start_ms;
  const fraction = span > 0 ? (timeMs - phase.start_ms) / span : 0;
  const targetSpan = counterpart.end_ms - counterpart.start_ms;
  return Math.round(counterpart.start_ms + Math.min(1, Math.max(0, fraction)) * targetSpan);
}

export function attemptsSharePhases(a: PhaseIndex, b: PhaseIndex): boolean {
  const ids = new Set(b.phases.map((p) => p.phase_id));
  return a.phases.some((p) => ids.has(p.phase_id));
}

/* -------------------------------------------------------------------------- */
/* Limitations                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Every caveat the run produced, deduplicated.
 *
 * `evidence.limitations` carries pipeline-level disclaimers (derived hold
 * polygons, missing clips, unreviewed results) that the review's own list does
 * not repeat. Showing only one of the two lists is how a placeholder ships
 * looking like a finished analysis.
 */
export function allLimitations(evidence: CvEvidence, reviewLimitations: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...reviewLimitations, ...evidence.limitations]) {
    const text = item.trim();
    if (text && !seen.has(text)) {
      seen.add(text);
      out.push(text);
    }
  }
  return out;
}
