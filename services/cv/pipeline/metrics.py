"""Observable per-phase measurements. Every metric names its formula and stays
in 2D image space - no force, load, 3D, or causality."""

from __future__ import annotations

import numpy as np

from .io import Track
from .phases import PhaseSeg

STILL_SPEED = 0.004  # normalized units/frame for hip stillness
MIN_NET_FOR_SWAY = 0.01  # net displacement below this makes the sway ratio unstable


def phase_metrics(seg: PhaseSeg, attempt_letter: str, hip: Track) -> list[dict]:
    metrics: list[dict] = []
    prefix = f"M-{attempt_letter}-{seg.phase_id}"

    metrics.append({
        "id": f"{prefix}-DUR", "label": "Phase duration",
        "value": float(seg.end_ms - seg.start_ms), "unit": "ms",
        "description": "Wall-clock time between the contact-state changes bounding this phase.",
    })

    regrabs = sum(e.regrab_count - 1 for e in seg.contacts
                  if seg.start_ms <= e.start_ms < seg.end_ms)
    if regrabs > 0:
        metrics.append({
            "id": f"{prefix}-REGRABS", "label": "Contact readjustments",
            "value": float(regrabs), "unit": "count",
            "description": "Number of times a limb briefly left and re-established the same "
                           "hold (merged overlap runs) for contacts starting in this phase.",
        })

    sel = np.where((hip.time_ms >= seg.start_ms) & (hip.time_ms <= seg.end_ms)
                   & ~np.isnan(hip.x))[0]
    if sel.size < 3:
        return metrics

    x, y, t = hip.x[sel], hip.y[sel], hip.time_ms[sel]
    speed = np.hypot(np.diff(x), np.diff(y))

    # Longest still interval of the projected hip.
    best = run = 0
    for s in speed:
        run = run + 1 if s <= STILL_SPEED else 0
        best = max(best, run)
    pause_ms = int(best * 1000 / 30)
    metrics.append({
        "id": f"{prefix}-PAUSE", "label": "Longest hip pause", "value": float(pause_ms),
        "unit": "ms",
        "description": "Longest interval with projected hip speed below threshold; 2D image-plane measure.",
    })

    # Net displacement of the projected hip across the phase.
    drift = float(np.hypot(x[-1] - x[0], y[-1] - y[0]))
    metrics.append({
        "id": f"{prefix}-HIPDRIFT", "label": "Projected hip displacement", "value": round(drift, 3),
        "unit": "normalized",
        "description": "Net 2D displacement of the hip midpoint over the phase; not a 3D or center-of-mass measurement.",
    })

    # Path length vs net displacement: how much the hip wandered per unit of
    # actual progress. Only meaningful when the hip actually moved somewhere.
    path_len = float(np.sum(speed))
    if drift >= MIN_NET_FOR_SWAY:
        metrics.append({
            "id": f"{prefix}-SWAY", "label": "Hip path/displacement ratio",
            "value": round(path_len / drift, 2), "unit": "ratio",
            "description": "Total 2D hip path length divided by net displacement over the "
                           "phase; 2D image-plane measure, only emitted when net displacement "
                           f">= {MIN_NET_FOR_SWAY}.",
        })
    return metrics
