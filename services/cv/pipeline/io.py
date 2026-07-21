"""Load landmark dumps and hold maps into per-limb point tracks."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

# Limb anchor points. Hands: wrist blended toward the index knuckle when the
# index is visible (fingers sit on the hold, the wrist hangs below it).
# Feet: ankle/toe average.
HAND_IDS = {"left_hand": (15, 19), "right_hand": (16, 20)}   # (wrist, index)
FOOT_IDS = {"left_foot": (27, 31), "right_foot": (28, 32)}   # (ankle, foot_index)
HIP_IDS = (23, 24)
INDEX_MIN_VIS = 0.3


@dataclass
class Track:
    """One limb's trajectory: arrays aligned to `time_ms`. NaN where missing."""

    time_ms: np.ndarray  # int, all frames of the clip
    x: np.ndarray
    y: np.ndarray
    visibility: np.ndarray


def _point(lms: dict[int, dict], ids: tuple[int, int], blend: bool) -> tuple[float, float, float]:
    a, b = ids
    if a not in lms:
        return (np.nan, np.nan, 0.0)
    pa = lms[a]
    if b in lms and (not blend or lms[b]["visibility"] >= INDEX_MIN_VIS):
        pb = lms[b]
        return ((pa["x"] + pb["x"]) / 2, (pa["y"] + pb["y"]) / 2,
                min(pa["visibility"], pb["visibility"]))
    return (pa["x"], pa["y"], pa["visibility"])


def load_tracks(landmarks_path: Path) -> tuple[dict[str, Track], dict]:
    """Return ({limb -> Track, plus 'hip'}, dump metadata)."""
    dump = json.loads(Path(landmarks_path).read_text(encoding="utf-8"))
    frames = dump["frames"]
    n = len(frames)
    names = list(HAND_IDS) + list(FOOT_IDS) + ["hip"]
    arrays = {name: (np.zeros(n, int), np.full(n, np.nan), np.full(n, np.nan), np.zeros(n))
              for name in names}

    for k, frame in enumerate(frames):
        lms = {lm["i"]: lm for lm in frame["landmarks"]}
        for name in names:
            arrays[name][0][k] = frame["timestamp_ms"]
            if not lms:
                continue
            if name in HAND_IDS:
                x, y, v = _point(lms, HAND_IDS[name], blend=True)
            elif name in FOOT_IDS:
                x, y, v = _point(lms, FOOT_IDS[name], blend=False)
            else:
                x, y, v = _point(lms, HIP_IDS, blend=False)
            arrays[name][1][k], arrays[name][2][k], arrays[name][3][k] = x, y, v

    tracks = {name: Track(t, x, y, v) for name, (t, x, y, v) in arrays.items()}
    meta = {key: dump[key] for key in ("source_video", "model", "fps", "width", "height")}
    return tracks, meta


def load_holds(holds_path: Path) -> dict:
    """Load a manual hold map: {route_id, route_name, holds: [{id,label,role,polygon}]}."""
    data = json.loads(Path(holds_path).read_text(encoding="utf-8"))
    for hold in data["holds"]:
        poly = np.asarray(hold["polygon"], dtype=np.float32)
        if poly.ndim != 2 or poly.shape[0] < 3 or poly.shape[1] != 2:
            raise ValueError(f"hold {hold['id']}: polygon must be >=3 [x,y] pairs")
        hold["_poly"] = poly
    return data
