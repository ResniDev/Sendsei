export type EvidenceQuality = "high" | "medium" | "low" | "insufficient";
export type AttemptKind = "failed" | "reference";
export type AnalysisMode = "standalone" | "comparison";
export type Limb = "left_hand" | "right_hand" | "left_foot" | "right_foot";

export interface Point {
  x: number;
  y: number;
  visibility?: number;
}

export interface Hold {
  id: string;
  label: string;
  polygon: [number, number][];
  role: "start" | "finish" | "hand" | "foot" | "mixed";
  appearance?: {
    visible_shape: "compact" | "elongated" | "large_volume" | "small_feature" | "unclassified";
    grip_type: "jug" | "crimp" | "sloper" | "pinch" | "pocket" | "unknown";
    source: "confirmed_wall_polygon" | "user_confirmed" | "endpoint_zone_only";
    confidence: number;
    note: string;
  };
}

export interface Contact {
  limb: Limb;
  hold_id: string;
  confidence: number;
  status: "confirmed" | "candidate" | "ambiguous";
}

export interface Metric {
  id: string;
  label: string;
  value: number;
  unit: "ms" | "normalized" | "degrees" | "ratio";
  description: string;
}

export interface LandmarkFrame {
  time_ms: number;
  points: Record<string, Point>;
}

export interface Phase {
  phase_id: string;
  label: string;
  start_ms: number;
  end_ms: number;
  contacts: Contact[];
  landmarks: LandmarkFrame[];
  metrics: Metric[];
  evidence_quality: EvidenceQuality;
  low_quality_reasons: string[];
}

export interface Attempt {
  video_url: string;
  duration_ms: number;
  phases: Phase[];
}

export interface DivergenceCandidate {
  id: string;
  phase_id: string;
  failed_metric_ids: string[];
  reference_metric_ids?: string[];
  reason: string;
  evidence_quality: EvidenceQuality;
}

export interface EvidenceFrame {
  frame_id: string;
  attempt: AttemptKind;
  phase_id: string;
  time_ms: number;
  image_url: string;
  caption: string;
  visible_landmarks: string[];
}

export interface CvEvidence {
  contract_version: "0.1.0";
  pipeline_version: string;
  route: {
    id: string;
    name: string;
    holds: Hold[];
  };
  attempts: { failed: Attempt; reference?: Attempt };
  divergence_candidates: DivergenceCandidate[];
  evidence_frames: EvidenceFrame[];
  limitations: string[];
}

export interface TimelineMark {
  id: string;
  phase_id: string;
  at_ms: number;
  label: string;
  category: "observed" | "calculated" | "inferred";
  note: string;
  metric_ids: string[];
}

export interface Review {
  contract_version: "0.1.0";
  analysis_mode?: AnalysisMode;
  summary: string;
  first_divergence: {
    phase_id: string;
    failed_frame_id: string;
    reference_frame_id?: string;
    observation: string;
    inference: string;
    evidence_quality: EvidenceQuality;
    metric_ids: string[];
    alternative_explanations: string[];
  };
  timeline_marks: TimelineMark[];
  one_cue: string;
  drill: string;
  limitations: string[];
}

export interface ReferenceValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateReviewReferences(
  evidence: CvEvidence,
  review: Review,
): ReferenceValidationResult {
  const phaseIds = new Set(
    Object.values(evidence.attempts).flatMap((attempt) =>
      attempt.phases.map((phase) => phase.phase_id),
    ),
  );
  const frameIds = new Set(evidence.evidence_frames.map((frame) => frame.frame_id));
  const metricIds = new Set(
    Object.values(evidence.attempts).flatMap((attempt) =>
      attempt.phases.flatMap((phase) => phase.metrics.map((metric) => metric.id)),
    ),
  );
  const errors: string[] = [];

  const requireId = (kind: string, id: string, ids: Set<string>) => {
    if (!ids.has(id)) errors.push(`Unknown ${kind}: ${id}`);
  };

  requireId("phase_id", review.first_divergence.phase_id, phaseIds);
  requireId("frame_id", review.first_divergence.failed_frame_id, frameIds);
  if (review.first_divergence.reference_frame_id) {
    requireId("frame_id", review.first_divergence.reference_frame_id, frameIds);
  }
  review.first_divergence.metric_ids.forEach((id) => requireId("metric_id", id, metricIds));

  review.timeline_marks.forEach((mark) => {
    requireId("phase_id", mark.phase_id, phaseIds);
    mark.metric_ids.forEach((id) => requireId("metric_id", id, metricIds));
  });

  return { valid: errors.length === 0, errors };
}

export * from "./analysis";
