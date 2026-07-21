export type EvidenceQuality = "high" | "medium" | "low" | "insufficient";
export type AttemptKind = "failed" | "reference";
export type AnalysisMode = "standalone" | "comparison";
export type EvidenceContractVersion = "0.1.0" | "0.2.0";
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
  role: "start" | "finish" | "hand" | "foot" | "mixed" | "unknown";
  centroid?: [number, number];
  route_membership?: "target_color" | "manual_exception";
  confirmation_source?: "user_confirmed" | "legacy_endpoint_zone";
  color?: {
    display_hex: string;
    oklab: [number, number, number];
    distance: number;
  };
  appearance?: {
    visible_shape: "compact" | "elongated" | "large_volume" | "small_feature" | "unclassified";
    grip_type: "jug" | "crimp" | "sloper" | "pinch" | "pocket" | "unknown";
    source: "confirmed_wall_polygon" | "user_confirmed" | "endpoint_zone_only";
    confidence: number;
    note: string;
  };
}

export interface RouteGraphNode {
  hold_id: string;
  centroid: [number, number];
  role: Hold["role"];
  role_source: "confirmed" | "inferred" | "unassigned";
}

export interface RouteGraphEdge {
  id: string;
  from_hold_id: string;
  to_hold_id: string;
  source: "observed_failed" | "observed_reference" | "computed_2d";
  score: number;
  reach_ratio: number;
  rationale: string;
}

export interface RoutePlan {
  source: "reference_observed" | "computed_2d" | "unavailable";
  hold_ids: string[];
  confidence: EvidenceQuality;
  next_options: RouteGraphEdge[];
  assumptions: string[];
}

export interface RouteGraph {
  nodes: RouteGraphNode[];
  edges: RouteGraphEdge[];
  suggested: RoutePlan;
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

/** A limb/hold pair gained or lost at a phase boundary. */
export interface LimbHold {
  limb: Limb;
  hold_id: string;
}

export type FlagKind =
  | "regrab"
  | "long_dwell"
  | "quick_execution"
  | "high_sway"
  | "low_visibility"
  | "crux_candidate";

/**
 * One observable event produced by a fixed pipeline rule. `formula` carries the
 * literal rule that fired — surface it verbatim rather than paraphrasing, so a
 * measurement can never be mistaken for an interpretation.
 */
export interface PhaseFlag {
  kind: FlagKind;
  phase_id: string;
  window: { start_ms: number; end_ms: number };
  limbs: Limb[];
  hold_ids: string[];
  landmark_ids: number[];
  metric_ids: string[];
  formula: string;
  evidence_quality: EvidenceQuality;
  quality_reasons: string[];
}

/** Top-ranked flags, ordered by fixed flag-kind priority. A mechanical ranking. */
export interface KeyMoment {
  rank: number;
  phase_id: string;
  kind: FlagKind;
  time_ms: number;
  formula: string;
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
  // Optional: emitted by cv-0.2.0+, absent from the 0.1.0 sample fixture.
  established?: LimbHold[];
  released?: LimbHold[];
  flags?: PhaseFlag[];
}

export interface Attempt {
  video_url: string;
  duration_ms: number;
  phases: Phase[];
  key_moments?: KeyMoment[];
  /** Present only when analysis stopped before the clip ended (e.g. top-out). */
  analysis_end_ms?: number;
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
  contract_version: EvidenceContractVersion;
  pipeline_version: string;
  route: {
    id: string;
    name: string;
    holds: Hold[];
    color_filter?: {
      display_hex: string;
      oklab: [number, number, number];
      tolerance: number;
      strict_off_color: true;
      confirmed_at: string;
    };
    graph?: RouteGraph;
  };
  attempts: { failed: Attempt; reference?: Attempt };
  divergence_candidates: DivergenceCandidate[];
  evidence_frames: EvidenceFrame[];
  limitations: string[];
  /** sha256 of the document's canonical JSON, this field excluded. */
  evidence_hash?: string;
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
  contract_version: EvidenceContractVersion;
  analysis_mode?: AnalysisMode;
  summary: string;
  first_divergence: {
    phase_id: string;
    failed_frame_id: string;
    reference_frame_id?: string | null;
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

  // Defensive: a model can return a structurally-malformed review (null
  // first_divergence, missing arrays). Turn that into a validation failure the
  // caller reports as invalid_model_output, never a raw crash.
  const requireId = (kind: string, id: unknown, ids: Set<string>) => {
    if (typeof id !== "string" || !ids.has(id)) errors.push(`Unknown ${kind}: ${String(id)}`);
  };

  const divergence = review.first_divergence;
  if (!divergence || typeof divergence !== "object") {
    errors.push("Missing first_divergence");
  } else {
    requireId("phase_id", divergence.phase_id, phaseIds);
    requireId("frame_id", divergence.failed_frame_id, frameIds);
    if (divergence.reference_frame_id) {
      requireId("frame_id", divergence.reference_frame_id, frameIds);
    }
    (Array.isArray(divergence.metric_ids) ? divergence.metric_ids : []).forEach((id) =>
      requireId("metric_id", id, metricIds),
    );
  }

  (Array.isArray(review.timeline_marks) ? review.timeline_marks : []).forEach((mark) => {
    requireId("phase_id", mark?.phase_id, phaseIds);
    (Array.isArray(mark?.metric_ids) ? mark.metric_ids : []).forEach((id) =>
      requireId("metric_id", id, metricIds),
    );
  });

  return { valid: errors.length === 0, errors };
}

export * from "./analysis.ts";
