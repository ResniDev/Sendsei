import type { Phase, PhaseFlag, Review, TimelineMark } from "@sendsei/contracts";

export type MoveVerdict = "turning_point" | "attention" | "efficient" | "steady" | "unclear";

export interface MoveAnalysis {
  phaseId: string;
  phaseLabel: string;
  atMs: number;
  verdict: MoveVerdict;
  verdictLabel: string;
  symbol: string;
  note: string;
  metricIds: string[];
  flagKinds: PhaseFlag["kind"][];
}

const VERDICT_PRESENTATION: Record<MoveVerdict, { label: string; symbol: string }> = {
  turning_point: { label: "Turning point", symbol: "!" },
  attention: { label: "Review", symbol: "?" },
  efficient: { label: "Efficient", symbol: "+" },
  steady: { label: "Steady", symbol: "=" },
  unclear: { label: "Unclear", symbol: "~" },
};

function fallbackNote(phase: Phase, flags: PhaseFlag[]): string {
  const kinds = new Set(flags.map((flag) => flag.kind));
  if (kinds.has("low_visibility")) return "Pose visibility is too low for a confident call.";
  if (kinds.has("regrab")) return "A repeated contact adjustment was detected in this phase.";
  if (kinds.has("high_sway")) return "The measured hip path was indirect relative to displacement.";
  if (kinds.has("long_dwell")) return "This phase took substantially longer than the attempt median.";
  if (kinds.has("quick_execution")) return "A new contact was established faster than the attempt median.";
  if (kinds.has("crux_candidate")) return "The deterministic scorer ranked this as a key mechanical moment.";
  return phase.low_quality_reasons[0] || "No unusual deterministic signal was recorded in this phase.";
}

function markForPhase(marks: TimelineMark[], phaseId: string): TimelineMark | undefined {
  return marks.find((mark) => mark.phase_id === phaseId);
}

export function buildMoveAnalysis(phases: Phase[], review: Review): MoveAnalysis[] {
  return phases.map((phase) => {
    const flags = phase.flags ?? [];
    const kinds = new Set(flags.map((flag) => flag.kind));
    const mark = markForPhase(review.timeline_marks, phase.phase_id);
    let verdict: MoveVerdict;
    if (phase.phase_id === review.first_divergence.phase_id) verdict = "turning_point";
    else if (phase.evidence_quality === "low" || phase.evidence_quality === "insufficient" || kinds.has("low_visibility")) verdict = "unclear";
    else if (kinds.has("regrab") || kinds.has("high_sway") || kinds.has("long_dwell") || kinds.has("crux_candidate") || mark?.category === "inferred") verdict = "attention";
    else if (kinds.has("quick_execution")) verdict = "efficient";
    else verdict = "steady";

    return {
      phaseId: phase.phase_id,
      phaseLabel: phase.label,
      atMs: mark?.at_ms ?? flags[0]?.window.start_ms ?? phase.start_ms,
      verdict,
      verdictLabel: VERDICT_PRESENTATION[verdict].label,
      symbol: VERDICT_PRESENTATION[verdict].symbol,
      note: mark?.note || fallbackNote(phase, flags),
      metricIds: mark?.metric_ids ?? flags.flatMap((flag) => flag.metric_ids),
      flagKinds: flags.map((flag) => flag.kind),
    };
  });
}
