"""Conservative smoothing: Savitzky-Golay on contiguous high-visibility spans.

Raw tracks are never mutated; callers keep both so smoothing artifacts stay
inspectable. Low-visibility frames are left untouched (no interpolation across
occlusion - inventing positions there would fabricate evidence).
"""

from __future__ import annotations

import numpy as np
from scipy.signal import savgol_filter

from .io import Track

WINDOW = 9          # frames (~0.3 s at 30 FPS); odd
POLYORDER = 2
MIN_VIS = 0.35      # only smooth spans where the limb is credibly tracked
MIN_SPAN = WINDOW


def _spans(mask: np.ndarray) -> list[tuple[int, int]]:
    """Contiguous True runs as (start, end_exclusive)."""
    out = []
    start = None
    for i, m in enumerate(mask):
        if m and start is None:
            start = i
        elif not m and start is not None:
            out.append((start, i))
            start = None
    if start is not None:
        out.append((start, len(mask)))
    return out


def smooth_track(track: Track) -> Track:
    mask = (track.visibility >= MIN_VIS) & ~np.isnan(track.x)
    sx, sy = track.x.copy(), track.y.copy()
    for start, end in _spans(mask):
        if end - start >= MIN_SPAN:
            sx[start:end] = savgol_filter(track.x[start:end], WINDOW, POLYORDER)
            sy[start:end] = savgol_filter(track.y[start:end], WINDOW, POLYORDER)
    return Track(track.time_ms, sx, sy, track.visibility)


def smooth_all(tracks: dict[str, Track]) -> dict[str, Track]:
    return {name: smooth_track(t) for name, t in tracks.items()}
