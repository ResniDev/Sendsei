"""Phase segmentation: a phase spans a stable set of confirmed contacts.

Boundaries occur where the confirmed contact state changes. Short segments
merge forward so noise does not fragment the timeline.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .contacts import LIMBS, ContactEvent
from .io import Track

MIN_PHASE_MS = 600
SHORT_LIMB_NAMES = {"left_hand": "LH", "right_hand": "RH", "left_foot": "LF", "right_foot": "RF"}
LOW_VIS = 0.5


@dataclass
class PhaseSeg:
    phase_id: str
    label: str
    start_ms: int
    end_ms: int
    contacts: list[ContactEvent] = field(default_factory=list)
    evidence_quality: str = "insufficient"
    low_quality_reasons: list[str] = field(default_factory=list)


def _state_at(t: int, events: list[ContactEvent]) -> frozenset[tuple[str, str]]:
    return frozenset(
        (e.limb, e.hold_id) for e in events
        if e.status == "confirmed" and e.start_ms <= t <= e.end_ms
    )


def segment_phases(
    events: list[ContactEvent],
    tracks: dict[str, Track],
    holds: dict,
    clip_end_ms: int,
) -> list[PhaseSeg]:
    confirmed = [e for e in events if e.status == "confirmed"]
    if not confirmed:
        return [_finalize(PhaseSeg("P1", "Whole attempt", 0, clip_end_ms, []), events, tracks, holds)]

    boundaries = sorted({0, clip_end_ms, *(e.start_ms for e in confirmed),
                         *(e.end_ms for e in confirmed)})
    # Merge boundaries closer than MIN_PHASE_MS (keep first and last).
    merged = [boundaries[0]]
    for b in boundaries[1:]:
        if b - merged[-1] >= MIN_PHASE_MS or b == boundaries[-1]:
            merged.append(b)

    segs: list[PhaseSeg] = []
    for i in range(len(merged) - 1):
        t0, t1 = merged[i], merged[i + 1]
        mid = (t0 + t1) // 2
        active = [e for e in events if e.start_ms <= t1 and e.end_ms >= t0]
        # Collapse consecutive segments with identical confirmed state.
        state = _state_at(mid, confirmed)
        if segs and state == segs[-1]._state:  # type: ignore[attr-defined]
            segs[-1].end_ms = t1
            segs[-1].contacts = _dedupe(segs[-1].contacts + active)
            continue
        seg = PhaseSeg("", "", t0, t1, _dedupe(active))
        seg._state = state  # type: ignore[attr-defined]
        segs.append(seg)

    hold_labels = {h["id"]: h["label"] for h in holds["holds"]}
    prev_state: frozenset = frozenset()
    for idx, seg in enumerate(segs, start=1):
        seg.phase_id = f"P{idx}"
        state = seg._state  # type: ignore[attr-defined]
        gained = state - prev_state
        if idx == 1:
            seg.label = "Establish"
        elif gained:
            seg.label = ", ".join(
                f"{SHORT_LIMB_NAMES[limb]}→{hold_labels.get(hold, hold)}"
                for limb, hold in sorted(gained)
            )
        else:
            seg.label = "Release / move"
        prev_state = state
        _finalize(seg, seg.contacts, tracks, holds)
    return segs


def _dedupe(events: list[ContactEvent]) -> list[ContactEvent]:
    seen: dict[tuple, ContactEvent] = {}
    for e in events:
        seen[(e.limb, e.hold_id, e.start_ms)] = e
    return sorted(seen.values(), key=lambda e: e.start_ms)


def _finalize(seg: PhaseSeg, events: list[ContactEvent], tracks: dict[str, Track], holds: dict) -> PhaseSeg:
    reasons: list[str] = []
    vis_scores = []
    fps_ms = 1000 / 30
    for limb in LIMBS:
        track = tracks[limb]
        sel = (track.time_ms >= seg.start_ms) & (track.time_ms <= seg.end_ms)
        vis = track.visibility[sel]
        if vis.size == 0:
            continue
        mean_vis = float(np.nanmean(vis))
        vis_scores.append(mean_vis)
        low = int((vis < LOW_VIS).sum())
        if mean_vis < LOW_VIS and low * fps_ms > 400:
            reasons.append(f"{limb.replace('_', ' ')} visibility below {LOW_VIS} for {low} frames")

    statuses = {e.status for e in events}
    if not vis_scores:
        seg.evidence_quality = "insufficient"
        reasons.append("no pose detected during this phase")
    elif not reasons and statuses <= {"confirmed"} and events:
        seg.evidence_quality = "high"
    elif len(reasons) <= 1 or "confirmed" in statuses:
        seg.evidence_quality = "medium"
        for e in events:
            if e.status != "confirmed" and e.reasons:
                reasons.append(f"{e.limb.replace('_', ' ')} on {e.hold_id}: {'; '.join(e.reasons)}")
    else:
        seg.evidence_quality = "low"
    seg.low_quality_reasons = reasons[:4]
    return seg
