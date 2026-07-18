"""Deterministic per-phase flags for the chess.com-style review timeline.

Each flag is an observable event produced by a fixed rule: kind, window,
limbs, metric references, the formula that fired, and evidence quality with
reasons. No narrative, no advice, no causality — GPT (or the labeled stub on
the worker) turns these into human annotations.
"""

from __future__ import annotations

import numpy as np

from .io import FOOT_IDS, HAND_IDS, HIP_IDS, Track
from .phases import PhaseSeg

LONG_DWELL_FACTOR = 2.0   # phase duration above this multiple of the median
QUICK_FACTOR = 0.5        # phase duration below this multiple of the median
HIGH_SWAY = 3.0           # hip path/displacement ratio above this
LOW_VIS = 0.5             # mean limb visibility below this
KEY_MOMENT_COUNT = 3

# Fixed ranking priority per flag kind (higher = surfaces first).
FLAG_PRIORITY = {
    "crux_candidate": 5.0,
    "regrab": 3.0,
    "high_sway": 2.5,
    "long_dwell": 2.0,
    "quick_execution": 1.5,
    "low_visibility": 0.5,
}


def _limb_landmarks(limbs: list[str]) -> list[int]:
    ids: list[int] = []
    for limb in limbs:
        if limb in HAND_IDS:
            ids.extend(HAND_IDS[limb])
        elif limb in FOOT_IDS:
            ids.extend(FOOT_IDS[limb])
    return sorted(ids) if ids else sorted(HIP_IDS)


def _metric_id(metrics: list[dict], suffix: str) -> list[str]:
    return [m["id"] for m in metrics if m["id"].endswith(f"-{suffix}")]


def _metric_value(metrics: list[dict], suffix: str) -> float | None:
    ids = _metric_id(metrics, suffix)
    if not ids:
        return None
    return next(m["value"] for m in metrics if m["id"] == ids[0])


def _mean_visibility(track: Track, t0: int, t1: int) -> float:
    sel = (track.time_ms >= t0) & (track.time_ms <= t1)
    vis = track.visibility[sel]
    return float(np.nanmean(vis)) if vis.size else 0.0


def _flag(kind: str, seg: PhaseSeg, window: tuple[int, int], limbs: list[str],
          hold_ids: list[str], metric_ids: list[str], formula: str,
          quality: str | None = None) -> dict:
    return {
        "kind": kind,
        "phase_id": seg.phase_id,
        "window": {"start_ms": int(window[0]), "end_ms": int(window[1])},
        "limbs": limbs,
        "hold_ids": hold_ids,
        "landmark_ids": _limb_landmarks(limbs),
        "metric_ids": metric_ids,
        "formula": formula,
        "evidence_quality": quality or seg.evidence_quality,
        "quality_reasons": list(seg.low_quality_reasons),
    }


def build_flags(segs: list[PhaseSeg], tracks: dict[str, Track],
                metrics_by_phase: dict[str, list[dict]]
                ) -> tuple[dict[str, list[dict]], list[dict]]:
    """Return ({phase_id: [flag, ...]}, key_moments)."""
    if not segs:
        return {}, []
    durations = [seg.end_ms - seg.start_ms for seg in segs]
    median_ms = float(np.median(durations))
    flags_by_phase: dict[str, list[dict]] = {seg.phase_id: [] for seg in segs}

    crux_scores: list[tuple[float, int, PhaseSeg]] = []
    for seg in segs:
        metrics = metrics_by_phase.get(seg.phase_id, [])
        dur = seg.end_ms - seg.start_ms
        flags = flags_by_phase[seg.phase_id]

        regrab_events = [e for e in seg.contacts
                         if seg.start_ms <= e.start_ms < seg.end_ms and e.regrab_count > 1]
        regrab_total = sum(e.regrab_count - 1 for e in regrab_events)
        if regrab_events:
            limbs = sorted({e.limb for e in regrab_events})
            confirmed_any = any(e.status == "confirmed" for e in regrab_events)
            flags.append(_flag(
                "regrab", seg,
                (max(seg.start_ms, min(e.start_ms for e in regrab_events)),
                 min(seg.end_ms, max(e.end_ms for e in regrab_events))),
                limbs, sorted({e.hold_id for e in regrab_events}),
                _metric_id(metrics, "REGRABS") + _metric_id(metrics, "DUR"),
                "same limb+hold overlap runs separated by <700 ms merged; "
                "flagged when merged runs > 1",
                quality=None if confirmed_any else "low"))

        if dur > LONG_DWELL_FACTOR * median_ms:
            flags.append(_flag(
                "long_dwell", seg, (seg.start_ms, seg.end_ms), [], [],
                _metric_id(metrics, "DUR") + _metric_id(metrics, "PAUSE"),
                f"phase duration {dur} ms > {LONG_DWELL_FACTOR} x median phase "
                f"duration ({median_ms:.0f} ms)"))

        if dur < QUICK_FACTOR * median_ms and seg.established:
            limbs = sorted({limb for limb, _ in seg.established})
            flags.append(_flag(
                "quick_execution", seg, (seg.start_ms, seg.end_ms),
                limbs, sorted({hold for _, hold in seg.established}),
                _metric_id(metrics, "DUR"),
                f"phase duration {dur} ms < {QUICK_FACTOR} x median phase "
                f"duration ({median_ms:.0f} ms) with a new contact established"))

        sway = _metric_value(metrics, "SWAY")
        if sway is not None and sway > HIGH_SWAY:
            flags.append(_flag(
                "high_sway", seg, (seg.start_ms, seg.end_ms), [], [],
                _metric_id(metrics, "SWAY") + _metric_id(metrics, "HIPDRIFT"),
                f"hip path/displacement ratio {sway} > {HIGH_SWAY}"))

        low_vis_limbs = sorted(
            limb for limb in {limb for limb, _ in seg.established}
            if _mean_visibility(tracks[limb], seg.start_ms, seg.end_ms) < LOW_VIS)
        if low_vis_limbs:
            flags.append(_flag(
                "low_visibility", seg, (seg.start_ms, seg.end_ms), low_vis_limbs,
                sorted({hold for limb, hold in seg.established if limb in low_vis_limbs}),
                _metric_id(metrics, "DUR"),
                f"mean visibility of a newly-establishing limb below {LOW_VIS} "
                "during the phase", quality="low"))

        crux = dur / median_ms + regrab_total + (sway or 0.0) / HIGH_SWAY
        crux_scores.append((round(crux, 4), seg.start_ms, seg))

    top_score = max(s for s, _, _ in crux_scores)
    _, _, crux_seg = min(t for t in crux_scores if t[0] == top_score)
    crux_metrics = metrics_by_phase.get(crux_seg.phase_id, [])
    flags_by_phase[crux_seg.phase_id].append(_flag(
        "crux_candidate", crux_seg, (crux_seg.start_ms, crux_seg.end_ms),
        sorted({limb for limb, _ in crux_seg.established}),
        sorted({hold for _, hold in crux_seg.established}),
        _metric_id(crux_metrics, "DUR") + _metric_id(crux_metrics, "REGRABS")
        + _metric_id(crux_metrics, "SWAY"),
        "highest of (duration/median + readjustment count + sway/threshold) "
        "across phases; a mechanical ranking, not a difficulty claim"))

    key_moments = _rank_key_moments(flags_by_phase)
    return flags_by_phase, key_moments


def _rank_key_moments(flags_by_phase: dict[str, list[dict]]) -> list[dict]:
    all_flags = [f for flags in flags_by_phase.values() for f in flags]
    ordered = sorted(all_flags, key=lambda f: (-FLAG_PRIORITY[f["kind"]],
                                               f["window"]["start_ms"], f["kind"]))
    return [{
        "rank": i + 1,
        "phase_id": f["phase_id"],
        "kind": f["kind"],
        "time_ms": f["window"]["start_ms"],
        "formula": "ranked by fixed flag-kind priority, ties by earliest time",
    } for i, f in enumerate(ordered[:KEY_MOMENT_COUNT])]
