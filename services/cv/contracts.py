"""Pydantic mirror of the shared analysis contract (cv_evidence.json v0.2.0).

MIRROR ONLY — sources of truth (partner-owned):
  packages/contracts/schemas/cv-evidence.schema.json   (frozen structure)
  packages/fixtures/sample/cv_evidence.json            (de facto phase shape;
                                                        the schema keeps phases
                                                        and divergence candidates
                                                        free-form)

Run `python contracts.py` to round-trip the real fixture.

The pipeline must never emit force/injury/3D/causality/probability claims;
this schema has no fields for them on purpose.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

CONTRACT_VERSION = "0.2.0"

# Every model below forbids extra keys. Pydantic's default is to ignore them,
# which is how `flags`, `key_moments`, `established`, `released`,
# `analysis_end_ms` and `evidence_hash` were all emitted for a whole release
# without this "contract-valid" gate ever checking a single one of them.
STRICT = ConfigDict(extra="forbid")

EvidenceQuality = Literal["high", "medium", "low", "insufficient"]
Limb = Literal["left_hand", "right_hand", "left_foot", "right_foot"]
# Fixture uses confirmed/ambiguous; the plan docs also name candidate/uncertain.
# To be settled with partner at the next contract sync.
ContactStatus = Literal["confirmed", "ambiguous", "candidate", "uncertain"]
HoldRole = Literal["start", "finish", "hand", "foot", "mixed", "unknown"]
AttemptKind = Literal["failed", "reference"]
PhaseFlagKind = Literal["crux_candidate", "regrab", "high_sway", "long_dwell", "quick_execution", "low_visibility"]

# Pipeline-side mapping: MediaPipe 33-landmark indices -> the named points the
# frontend fixture renders. Composite points average their source landmarks.
POINT_FROM_MEDIAPIPE: dict[str, list[int]] = {
    "head": [0],                 # nose
    "left_shoulder": [11],
    "right_shoulder": [12],
    "left_hand": [15],           # left wrist
    "right_hand": [16],          # right wrist
    "hip": [23, 24],             # mid-hip
    "left_foot": [27, 31],      # ankle + foot index
    "right_foot": [28, 32],
}


class Hold(BaseModel):
    id: str
    label: str
    polygon: list[list[float]] = Field(min_length=3)  # normalized [x, y], 0..1
    role: HoldRole


class Route(BaseModel):
    id: str
    name: str
    holds: list[Hold] = Field(min_length=1)
    color_filter: Optional[dict[str, Any]] = None
    graph: Optional[dict[str, Any]] = None


class Contact(BaseModel):
    limb: Limb
    hold_id: Optional[str] = None
    confidence: float = Field(ge=0, le=1)
    status: ContactStatus


class LandmarkPoint(BaseModel):
    x: float
    y: float
    visibility: Optional[float] = None


class LandmarkSample(BaseModel):
    time_ms: int
    points: dict[str, LandmarkPoint]  # keys per POINT_FROM_MEDIAPIPE


class Metric(BaseModel):
    id: str  # e.g. "M-F-P4-DRIFT" (attempt letter, phase, name)
    label: str
    value: float
    unit: str
    description: str  # human-readable derivation; keep honest ("2D proxy...")


FlagKind = Literal["regrab", "long_dwell", "quick_execution", "high_sway",
                   "low_visibility", "crux_candidate"]


class ContactRef(BaseModel):
    """A limb/hold pair gained or lost at a phase boundary."""
    model_config = STRICT
    limb: Limb
    hold_id: str


class FlagWindow(BaseModel):
    model_config = STRICT
    start_ms: int
    end_ms: int


class Flag(BaseModel):
    """One observable event produced by a fixed rule. `formula` carries the
    literal rule that fired, so every flag stays auditable end to end."""
    model_config = STRICT
    kind: FlagKind
    phase_id: str
    window: FlagWindow
    limbs: list[Limb] = Field(default_factory=list)
    hold_ids: list[str] = Field(default_factory=list)
    landmark_ids: list[int] = Field(default_factory=list)  # MediaPipe indices
    metric_ids: list[str] = Field(default_factory=list)
    formula: str
    evidence_quality: EvidenceQuality
    quality_reasons: list[str] = Field(default_factory=list)


class KeyMoment(BaseModel):
    model_config = STRICT
    rank: int = Field(ge=1)
    phase_id: str
    kind: FlagKind
    time_ms: int = Field(ge=0)
    formula: str


class Phase(BaseModel):
    model_config = STRICT
    phase_id: str
    label: str
    start_ms: int
    end_ms: int
    contacts: list[Contact] = Field(default_factory=list)
    established: list[ContactRef] = Field(default_factory=list)
    released: list[ContactRef] = Field(default_factory=list)
    landmarks: list[LandmarkSample] = Field(default_factory=list)
    metrics: list[Metric] = Field(default_factory=list)
    flags: list[Flag] = Field(default_factory=list)
    evidence_quality: EvidenceQuality
    low_quality_reasons: list[str] = Field(default_factory=list)


class Attempt(BaseModel):
    model_config = STRICT
    video_url: str
    duration_ms: int = Field(ge=1)
    phases: list[Phase] = Field(min_length=1)
    key_moments: list[KeyMoment] = Field(default_factory=list)
    # Present only when analysis stopped before the clip ended (e.g. top-out).
    analysis_end_ms: Optional[int] = None


class DivergenceCandidate(BaseModel):
    id: str
    phase_id: str
    failed_metric_ids: list[str] = Field(default_factory=list)
    reference_metric_ids: list[str] = Field(default_factory=list)
    reason: str  # observable evidence, never a narrative conclusion
    evidence_quality: EvidenceQuality


class EvidenceFrame(BaseModel):
    frame_id: str  # stable, e.g. "F-104" (failed) / "R-097" (reference)
    attempt: AttemptKind
    phase_id: str
    time_ms: int = Field(ge=0)
    image_url: str
    caption: str
    visible_landmarks: list[str] = Field(default_factory=list)


class CvEvidence(BaseModel):
    model_config = STRICT
    contract_version: Literal["0.1.0"] = CONTRACT_VERSION
    pipeline_version: str
    route: Route
    attempts: dict[AttemptKind, Attempt]
    divergence_candidates: list[DivergenceCandidate] = Field(default_factory=list)
    evidence_frames: list[EvidenceFrame] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    # sha256 of the document's canonical JSON, this field excluded.
    evidence_hash: Optional[str] = Field(default=None, pattern=r"^sha256:[0-9a-f]{64}$")


# --- Review side -----------------------------------------------------------
# The canonical timeline_marks shape is the one the OpenAI Structured Output
# schema forces (apps/web/lib/openai/review-output-schema.ts). The worker's
# deterministic stub must emit the same shape or the frontend gets `undefined`
# for `at_ms` depending on which producer answered.

MarkCategory = Literal["observed", "calculated", "inferred"]


class TimelineMark(BaseModel):
    model_config = STRICT
    id: str
    phase_id: str
    at_ms: int = Field(ge=0)
    label: str
    category: MarkCategory
    note: str
    metric_ids: list[str] = Field(default_factory=list)


class FirstDivergence(BaseModel):
    model_config = STRICT
    phase_id: str
    failed_frame_id: str
    reference_frame_id: str
    observation: str
    inference: str
    evidence_quality: EvidenceQuality
    metric_ids: list[str] = Field(default_factory=list)
    alternative_explanations: list[str] = Field(default_factory=list)


class Review(BaseModel):
    model_config = STRICT
    contract_version: Literal["0.1.0"] = CONTRACT_VERSION
    summary: str
    first_divergence: FirstDivergence
    timeline_marks: list[TimelineMark] = Field(default_factory=list)
    one_cue: str
    drill: str
    limitations: list[str] = Field(default_factory=list)


if __name__ == "__main__":
    fixture_path = Path(__file__).parents[2] / "packages" / "fixtures" / "sample" / "cv_evidence.json"
    data = json.loads(fixture_path.read_text(encoding="utf-8"))
    parsed = CvEvidence.model_validate(data)
    n_phases = sum(len(a.phases) for a in parsed.attempts.values())
    print(f"OK: {fixture_path.name} round-trips ({n_phases} phases, "
          f"{len(parsed.divergence_candidates)} divergence candidates, "
          f"{len(parsed.evidence_frames)} evidence frames)")
