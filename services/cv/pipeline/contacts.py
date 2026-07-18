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
REGRAB_GAP_MS = 700     # same limb+hold events closer than this merge into one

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
    regrab_count: int = 1  # original overlap runs merged into this event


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

    return merge_regrabs([e for e in events if e is not None])


_STATUS_RANK = {"ambiguous": 0, "candidate": 1, "confirmed": 2}


def merge_regrabs(events: list[ContactEvent]) -> list[ContactEvent]:
    """Merge same limb+hold events separated by a short gap into one event.

    Only merges when the limb did not contact any other hold during the gap
    (otherwise the limb genuinely moved away and back). The number of original
    runs is preserved in `regrab_count` so readjustments stay observable data.
    """
    by_limb: dict[str, list[ContactEvent]] = {}
    for e in sorted(events, key=lambda e: (e.limb, e.start_ms, e.hold_id)):
        by_limb.setdefault(e.limb, []).append(e)

    merged: list[ContactEvent] = []
    for limb in sorted(by_limb):
        seq = by_limb[limb]
        out: list[ContactEvent] = []
        for e in seq:
            prev = out[-1] if out else None
            gap = e.start_ms - prev.end_ms if prev is not None else -1
            if (prev is not None and prev.hold_id == e.hold_id
                    and 0 <= gap < REGRAB_GAP_MS
                    and not _moved_elsewhere(seq, e.hold_id, prev.end_ms, e.start_ms)):
                prev.end_ms, prev.end_idx = e.end_ms, e.end_idx
                if _STATUS_RANK[e.status] > _STATUS_RANK[prev.status]:
                    prev.status = e.status
                prev.confidence = max(prev.confidence, e.confidence)
                prev.regrab_count += e.regrab_count
                prev.reasons = _dedupe_reasons(
                    prev.reasons + e.reasons + [f"merged regrab (gap {gap} ms)"])
                continue
            out.append(e)
        merged.extend(out)
    return sorted(merged, key=lambda e: (e.start_ms, e.limb, e.hold_id))


def _moved_elsewhere(seq: list[ContactEvent], hold_id: str, gap_start: int, gap_end: int) -> bool:
    return any(e.hold_id != hold_id and e.start_ms < gap_end and e.end_ms > gap_start
               for e in seq)


def _dedupe_reasons(reasons: list[str]) -> list[str]:
    seen: list[str] = []
    for r in reasons:
        if r not in seen:
            seen.append(r)
    return seen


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
