"""Deterministic contact detection: limb point inside (dilated) hold polygon.

Output is events with explicit status and the reasons behind it - never a
conclusion. Thresholds are module constants so they can be tuned and audited.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

from .io import Track

MARGIN = 0.030          # normalized distance outside the polygon still counted
MAX_GAP_FRAMES = 4      # bridge short containment dropouts
CONFIRM_FRAMES = 15     # ~0.5 s persistent overlap
CANDIDATE_FRAMES = 6    # ~0.2 s: kept as candidate (fast bumps can be real)
AMBIGUOUS_VIS = 0.45    # mean visibility below this -> ambiguous
STILL_SPEED = 0.008     # normalized units/frame: endpoint considered "still"

LIMBS = ("left_hand", "right_hand", "left_foot", "right_foot")


@dataclass
class ContactEvent:
    limb: str
    hold_id: str
    status: str          # confirmed | candidate | ambiguous
    confidence: float
    start_ms: int
    end_ms: int
    start_idx: int
    end_idx: int         # inclusive
    reasons: list[str] = field(default_factory=list)


def _containing_hold(x: float, y: float, holds: list[dict]) -> str | None:
    best_id, best_dist = None, -1e9
    for hold in holds:
        # pointPolygonTest > 0 inside; negative is distance outside.
        dist = cv2.pointPolygonTest(hold["_poly"], (float(x), float(y)), True)
        if dist >= -MARGIN and dist > best_dist:
            best_id, best_dist = hold["id"], dist
    return best_id


def detect_contacts(tracks: dict[str, Track], holds: dict) -> list[ContactEvent]:
    events: list[ContactEvent] = []
    hold_list = holds["holds"]
    for limb in LIMBS:
        track = tracks[limb]
        n = len(track.time_ms)
        hits: list[str | None] = [None] * n
        for k in range(n):
            if np.isnan(track.x[k]):
                continue
            hits[k] = _containing_hold(track.x[k], track.y[k], hold_list)

        # Runs per hold id, bridging gaps up to MAX_GAP_FRAMES.
        k = 0
        while k < n:
            hold_id = hits[k]
            if hold_id is None:
                k += 1
                continue
            end = k
            gap = 0
            j = k + 1
            while j < n and gap <= MAX_GAP_FRAMES:
                if hits[j] == hold_id:
                    end = j
                    gap = 0
                else:
                    gap += 1
                j += 1
            events.append(_classify(track, limb, hold_id, k, end))
            k = end + 1

    return [e for e in events if e is not None]


def _classify(track: Track, limb: str, hold_id: str, start: int, end: int) -> ContactEvent | None:
    length = end - start + 1
    if length < CANDIDATE_FRAMES:
        return None
    vis = track.visibility[start:end + 1]
    mean_vis = float(np.nanmean(vis))
    dx = np.diff(track.x[start:end + 1])
    dy = np.diff(track.y[start:end + 1])
    speed = float(np.nanmedian(np.hypot(dx, dy))) if length > 1 else 0.0

    reasons: list[str] = []
    if length >= CONFIRM_FRAMES and speed <= STILL_SPEED:
        status = "confirmed"
    else:
        status = "candidate"
        if length < CONFIRM_FRAMES:
            reasons.append(f"overlap lasted {length} frames (<{CONFIRM_FRAMES})")
        if speed > STILL_SPEED:
            reasons.append(f"median speed {speed:.4f} above still threshold")
    if mean_vis < AMBIGUOUS_VIS:
        status = "ambiguous"
        reasons.append(f"{limb} mean visibility {mean_vis:.2f} during overlap")

    stillness = 1.0 if speed <= STILL_SPEED else max(0.0, 1.0 - (speed - STILL_SPEED) * 40)
    confidence = round(min(1.0, 0.6 * mean_vis + 0.4 * stillness), 2)
    return ContactEvent(
        limb=limb, hold_id=hold_id, status=status, confidence=confidence,
        start_ms=int(track.time_ms[start]), end_ms=int(track.time_ms[end]),
        start_idx=start, end_idx=end, reasons=reasons,
    )
