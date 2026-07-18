"""Pydantic mirror of the shared analysis contract (cv_evidence.json).

MIRROR ONLY — the source of truth is `packages/contracts/` (partner-owned).
Any change here must first be agreed with the partner and frozen as a new
version. Current version: 0.1.0 (per BUILD_PLAN_YOU_GABO.md, not yet frozen).

The pipeline must never emit force/injury/3D/causality/probability claims;
this schema has no fields for them on purpose.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

PIPELINE_VERSION = "0.1.0"

EvidenceQuality = Literal["high", "medium", "low", "insufficient"]
Limb = Literal["left_hand", "right_hand", "left_foot", "right_foot"]
ContactState = Literal["candidate", "confirmed", "uncertain"]
AttemptKind = Literal["failed", "reference"]


class Hold(BaseModel):
    id: str
    polygon: list[list[float]]  # normalized [x, y] vertices in wall-image space
    role: Optional[str] = None  # start | finish | intermediate


class Route(BaseModel):
    id: str
    holds: list[Hold] = Field(default_factory=list)


class Contact(BaseModel):
    limb: Limb
    hold_id: Optional[str] = None  # None = limb not on any confirmed hold
    state: ContactState
    start_ms: int
    end_ms: Optional[int] = None
    reasons: list[str] = Field(default_factory=list)  # why candidate/uncertain


class Metric(BaseModel):
    metric_id: str
    name: str
    value: float
    formula: str  # human-readable derivation, e.g. "mean |v| of landmark 16 over phase"
    landmark_ids: list[int] = Field(default_factory=list)
    start_ms: int
    end_ms: int


class PhaseWindow(BaseModel):
    start_ms: int
    end_ms: int


class Phase(BaseModel):
    phase_id: str
    windows: dict[AttemptKind, PhaseWindow]  # time range of this phase per attempt
    contacts: list[Contact] = Field(default_factory=list)
    landmark_ids: list[int] = Field(default_factory=list)  # landmarks the overlay needs
    metrics: list[Metric] = Field(default_factory=list)
    evidence_quality: EvidenceQuality = "insufficient"
    quality_reasons: list[str] = Field(default_factory=list)  # e.g. "right hand hidden for 18 frames"


class Attempt(BaseModel):
    video_url: str
    duration_ms: int
    phases: list[Phase] = Field(default_factory=list)


class DivergenceCandidate(BaseModel):
    phase_id: str
    failed_frame_id: str
    reference_frame_id: str
    kind: Literal["different_next_contact", "different_limb_order", "timing", "trajectory"]
    reasons: list[str] = Field(default_factory=list)  # observable evidence, never a narrative
    metric_ids: list[str] = Field(default_factory=list)
    evidence_quality: EvidenceQuality


class EvidenceFrame(BaseModel):
    frame_id: str  # stable, e.g. "F-104" (failed) / "R-097" (reference)
    attempt: AttemptKind
    timestamp_ms: int
    image_url: str


class CvEvidence(BaseModel):
    pipeline_version: str = PIPELINE_VERSION
    route: Route
    attempts: dict[AttemptKind, Attempt]
    divergence_candidates: list[DivergenceCandidate] = Field(default_factory=list)
    evidence_frames: list[EvidenceFrame] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


if __name__ == "__main__":
    # Round-trip the fixture example from BUILD_PLAN_YOU_GABO.md.
    fixture = {
        "pipeline_version": "0.1.0",
        "route": {
            "id": "demo-route",
            "holds": [{"id": "H1", "polygon": [[0.1, 0.8], [0.2, 0.8]], "role": "start"}],
        },
        "attempts": {
            "failed": {"video_url": "signed-or-local-url", "duration_ms": 24000, "phases": []},
            "reference": {"video_url": "signed-or-local-url", "duration_ms": 22000, "phases": []},
        },
        "divergence_candidates": [],
        "evidence_frames": [],
        "limitations": [],
    }
    parsed = CvEvidence.model_validate(fixture)
    assert parsed.model_dump(mode="json")["route"]["id"] == "demo-route"
    print("cv_evidence.json v0.1.0 fixture validates OK")
