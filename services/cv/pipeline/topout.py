"""Detect where analysis should stop: the top-out.

The pipeline analyzes the climb, not the descent. Two deterministic rules,
tried in order; when neither fires the whole clip is analyzed. Only confirmed
HAND contacts drive the decision — feet are always below the top hand, so a
foot-based rule would fire mid-climb.
"""

from __future__ import annotations

import numpy as np

from .contacts import ContactEvent

CONTROL_MS = 1000       # finish hold held this long counts as controlled
DESCENT_MARGIN = 0.10   # normalized y below the highest hand hold -> descent
HANDS = ("left_hand", "right_hand")


def _centroid_y(hold: dict) -> float:
    return float(np.mean([p[1] for p in hold["polygon"]]))


def detect_analysis_end(events: list[ContactEvent], holds: dict,
                        clip_end_ms: int) -> tuple[int, list[str]]:
    """Return (analysis_end_ms, limitation_strings)."""
    holds_by_id = {h["id"]: h for h in holds["holds"]}
    finish_ids = {h["id"] for h in holds["holds"] if h["role"] == "finish"}
    confirmed_hands = sorted(
        (e for e in events if e.limb in HANDS and e.status == "confirmed"),
        key=lambda e: (e.start_ms, e.limb, e.hold_id))

    for e in confirmed_hands:
        if e.hold_id in finish_ids and e.end_ms - e.start_ms >= CONTROL_MS:
            end = e.start_ms + CONTROL_MS
            return end, [
                f"Analysis truncated at top-out (t={end} ms): {e.limb.replace('_', ' ')} "
                f"held finish hold {e.hold_id} for {CONTROL_MS} ms; the descent is not analyzed."]

    highest_y: float | None = None
    for e in confirmed_hands:
        y = _centroid_y(holds_by_id[e.hold_id])
        if highest_y is None or y < highest_y:
            highest_y = y
            continue
        if y > highest_y + DESCENT_MARGIN:
            return e.start_ms, [
                f"Analysis truncated at top-out (t={e.start_ms} ms): "
                f"{e.limb.replace('_', ' ')} contacted {e.hold_id} well below the highest "
                f"reached hold; the descent is not analyzed."]
    return clip_end_ms, []


def truncate_events(events: list[ContactEvent], end_ms: int) -> list[ContactEvent]:
    """Drop events starting at/after end_ms; clip events spanning it."""
    kept: list[ContactEvent] = []
    for e in events:
        if e.start_ms >= end_ms:
            continue
        if e.end_ms > end_ms:
            e.end_ms = end_ms
        kept.append(e)
    return kept
