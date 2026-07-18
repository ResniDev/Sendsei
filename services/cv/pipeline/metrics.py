"""Observable per-phase measurements. Every metric names its formula and stays
in 2D image space - no force, load, 3D, or causality."""

from __future__ import annotations

import numpy as np

from .io import Track
from .phases import PhaseSeg

STILL_SPEED = 0.004  # normalized units/frame for hip stillness


def phase_metrics(seg: PhaseSeg, attempt_letter: str, hip: Track) -> list[dict]:
    sel = np.where((hip.time_ms >= seg.start_ms) & (hip.time_ms <= seg.end_ms)
                   & ~np.isnan(hip.x))[0]
    metrics: list[dict] = []
    prefix = f"M-{attempt_letter}-{seg.phase_id}"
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
    return metrics
