"""Derive a hold map from where limbs dwell, when no manual map exists.

The hand-authored `data/holds.demo.json` was itself drawn by eye from a
dwell-cluster plot of one clip (`data/wall_dwell.png`). This module automates
exactly that reading so the pipeline works on arbitrary footage instead of one
gym wall.

What this is: a record of where limbs came to rest. What this is NOT: hold
detection. Nothing here looks at the wall's pixels, so a hold nobody touched
does not exist as far as this module is concerned, and a rest position on a
volume or a smear is indistinguishable from a hold. Both facts are reported in
the emitted limitation string rather than hidden.

Determinism is a hard requirement (`pipeline.run --self-check` asserts
byte-identical reruns): every float is rounded before it is compared or sorted,
no set/dict iteration order reaches the output, and there is no RNG or clock.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .contacts import LIMBS
from .io import Track

DWELL_SPEED = 0.006        # normalized units/frame below which a limb is "still"
DWELL_MIN_FRAMES = 12      # ~0.40 s at 30 fps
DWELL_MIN_VIS = 0.45       # matches contacts.AMBIGUOUS_VIS
DWELL_GAP_FRAMES = 2       # bridge single-frame tracking dropouts inside a dwell
CLUSTER_RADIUS = 0.045     # normalized single-link merge distance
MIN_CLUSTER_MS = 600       # total dwell across all clips to keep a cluster
MIN_CLUSTER_SPANS = 2      # ...or one span worth >= 2 * MIN_CLUSTER_MS
PAD = 0.030                # half-extent padding; matches contacts.MARGIN
MIN_HALF, MAX_HALF = 0.025, 0.060
QUANT = 4                  # decimal places for every emitted float
START_WINDOW_MS = 1500     # start holds are grabbed this soon after the first dwell
FINISH_TAIL_FRAC = 0.60    # finish candidates are first touched after this point

HANDS = ("left_hand", "right_hand")


@dataclass(frozen=True)
class DwellSpan:
    """One continuous interval where a limb held still near one spot."""

    clip: str
    limb: str
    start_ms: int
    end_ms: int
    cx: float
    cy: float

    @property
    def dwell_ms(self) -> int:
        return self.end_ms - self.start_ms

    @property
    def is_hand(self) -> bool:
        return self.limb in HANDS


def _runs(mask: np.ndarray, gap: int) -> list[tuple[int, int]]:
    """Contiguous True runs in `mask`, bridging False gaps of at most `gap`."""
    runs: list[tuple[int, int]] = []
    start = None
    hole = 0
    for i, on in enumerate(mask):
        if on:
            if start is None:
                start = i
            hole = 0
        elif start is not None:
            hole += 1
            if hole > gap:
                runs.append((start, i - hole))
                start, hole = None, 0
    if start is not None:
        runs.append((start, len(mask) - 1 - hole))
    return [(a, b) for a, b in runs if b >= a]


def find_dwell_spans(tracks: dict[str, Track], clip: str) -> list[DwellSpan]:
    """Intervals where each limb was still, visible and tracked."""
    spans: list[DwellSpan] = []
    for limb in LIMBS:
        track = tracks[limb]
        n = len(track.time_ms)
        if n < DWELL_MIN_FRAMES:
            continue
        # Per-frame speed, forward difference; frame 0 inherits frame 1's speed.
        dx = np.diff(track.x, prepend=track.x[0])
        dy = np.diff(track.y, prepend=track.y[0])
        speed = np.hypot(dx, dy)
        still = (
            ~np.isnan(track.x)
            & (np.nan_to_num(speed, nan=1.0) <= DWELL_SPEED)
            & (track.visibility >= DWELL_MIN_VIS)
        )
        for a, b in _runs(still, DWELL_GAP_FRAMES):
            if b - a + 1 < DWELL_MIN_FRAMES:
                continue
            spans.append(DwellSpan(
                clip=clip, limb=limb,
                start_ms=int(track.time_ms[a]), end_ms=int(track.time_ms[b]),
                cx=round(float(np.nanmedian(track.x[a:b + 1])), QUANT),
                cy=round(float(np.nanmedian(track.y[a:b + 1])), QUANT),
            ))
    return spans


def _centroid(spans: list[DwellSpan]) -> tuple[float, float]:
    """Dwell-weighted centroid — a 3 s rest should outweigh a 0.4 s touch."""
    weights = [max(s.dwell_ms, 1) for s in spans]
    total = float(sum(weights))
    cx = sum(s.cx * w for s, w in zip(spans, weights)) / total
    cy = sum(s.cy * w for s, w in zip(spans, weights)) / total
    return round(cx, QUANT), round(cy, QUANT)


def cluster_spans(spans: list[DwellSpan]) -> list[list[DwellSpan]]:
    """Greedy single-link clustering, then a fixpoint merge pass.

    Input is fully ordered before assignment, so greedy is deterministic.
    """
    ordered = sorted(spans, key=lambda s: (-s.cy, s.cx, s.clip, s.limb, s.start_ms))
    clusters: list[list[DwellSpan]] = []
    for span in ordered:
        for cluster in clusters:
            cx, cy = _centroid(cluster)
            if np.hypot(span.cx - cx, span.cy - cy) <= CLUSTER_RADIUS:
                cluster.append(span)
                break
        else:
            clusters.append([span])

    # Assignment order can leave two clusters whose centroids have since drifted
    # within radius of each other; merge until stable.
    merged = True
    while merged:
        merged = False
        for i in range(len(clusters)):
            for j in range(i + 1, len(clusters)):
                ax, ay = _centroid(clusters[i])
                bx, by = _centroid(clusters[j])
                if np.hypot(ax - bx, ay - by) <= CLUSTER_RADIUS:
                    clusters[i].extend(clusters[j])
                    del clusters[j]
                    merged = True
                    break
            if merged:
                break
    return clusters


def _keep(cluster: list[DwellSpan]) -> bool:
    total = sum(s.dwell_ms for s in cluster)
    if len(cluster) >= MIN_CLUSTER_SPANS:
        return total >= MIN_CLUSTER_MS
    return total >= 2 * MIN_CLUSTER_MS


def _rect(cluster: list[DwellSpan]) -> list[list[float]]:
    """Axis-aligned rect around a cluster, in TL/TR/BR/BL order."""
    cx, cy = _centroid(cluster)
    xs = [s.cx for s in cluster]
    ys = [s.cy for s in cluster]
    hx = min(max((max(xs) - min(xs)) / 2 + PAD, MIN_HALF), MAX_HALF)
    hy = min(max((max(ys) - min(ys)) / 2 + PAD, MIN_HALF), MAX_HALF)
    x0, x1 = round(max(0.0, cx - hx), QUANT), round(min(1.0, cx + hx), QUANT)
    y0, y1 = round(max(0.0, cy - hy), QUANT), round(min(1.0, cy + hy), QUANT)
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def _deoverlap(rects: list[list[list[float]]]) -> list[list[list[float]]]:
    """Shrink intersecting rects apart along their axis of greater separation.

    Overlapping polygons make `contacts._containing_hold` pick by signed
    distance, which is deterministic but semantically arbitrary — a limb would
    be assigned to whichever hold it sits deeper inside.
    """
    out = [[list(p) for p in r] for r in rects]
    for i in range(len(out)):
        for j in range(i + 1, len(out)):
            a, b = out[i], out[j]
            ax0, ay0, ax1, ay1 = a[0][0], a[0][1], a[2][0], a[2][1]
            bx0, by0, bx1, by1 = b[0][0], b[0][1], b[2][0], b[2][1]
            ox = min(ax1, bx1) - max(ax0, bx0)
            oy = min(ay1, by1) - max(ay0, by0)
            if ox <= 0 or oy <= 0:
                continue
            acx, acy = (ax0 + ax1) / 2, (ay0 + ay1) / 2
            bcx, bcy = (bx0 + bx1) / 2, (by0 + by1) / 2
            if abs(acx - bcx) >= abs(acy - bcy):
                trim = round(ox / 2 + 1e-4, QUANT)
                if acx <= bcx:
                    a[1][0] = a[2][0] = round(ax1 - trim, QUANT)
                    b[0][0] = b[3][0] = round(bx0 + trim, QUANT)
                else:
                    b[1][0] = b[2][0] = round(bx1 - trim, QUANT)
                    a[0][0] = a[3][0] = round(ax0 + trim, QUANT)
            else:
                trim = round(oy / 2 + 1e-4, QUANT)
                if acy <= bcy:
                    a[2][1] = a[3][1] = round(ay1 - trim, QUANT)
                    b[0][1] = b[1][1] = round(by0 + trim, QUANT)
                else:
                    b[2][1] = b[3][1] = round(by1 - trim, QUANT)
                    a[0][1] = a[1][1] = round(ay0 + trim, QUANT)
    return out


def _label(cx: float, cy: float, role: str) -> str:
    vertical = "Low" if cy >= 0.66 else "Mid" if cy >= 0.33 else "High"
    horizontal = "left" if cx < 0.33 else "centre" if cx < 0.66 else "right"
    noun = {"start": "start hold", "finish": "finish hold",
            "foot": "foot hold", "hand": "hand hold"}.get(role, "hold")
    return f"{vertical}-{horizontal} {noun}"


def _assign_roles(clusters: list[list[DwellSpan]],
                  clip_ends: dict[str, int]) -> list[str]:
    """Base role from which limbs touched, then start/finish overrides."""
    roles: list[str] = []
    for cluster in clusters:
        hands = any(s.is_hand for s in cluster)
        feet = any(not s.is_hand for s in cluster)
        roles.append("mixed" if hands and feet else "hand" if hands else "foot")

    hand_idx = [i for i, c in enumerate(clusters) if any(s.is_hand for s in c)]
    if not hand_idx:
        return roles

    def first_hand_ms(i: int) -> int:
        return min(s.start_ms for s in clusters[i] if s.is_hand)

    # Start: the lowest hold a hand reached in the opening window.
    opening = min(first_hand_ms(i) for i in hand_idx)
    early = [i for i in hand_idx if first_hand_ms(i) <= opening + START_WINDOW_MS]
    start_i = max(early or hand_idx, key=lambda i: (_centroid(clusters[i])[1], -i))

    # Finish: the highest hold a hand reached late in the clip. topout.py needs
    # exactly one to exist or it silently falls back to a weaker descent rule.
    def late(i: int) -> bool:
        return any(s.is_hand and s.start_ms >= FINISH_TAIL_FRAC * clip_ends.get(s.clip, 0)
                   for s in clusters[i])

    tail = [i for i in hand_idx if late(i) and i != start_i]
    pool = tail or [i for i in hand_idx if i != start_i] or hand_idx
    finish_i = min(pool, key=lambda i: (_centroid(clusters[i])[1], i))

    roles[start_i] = "start"
    if finish_i != start_i:
        roles[finish_i] = "finish"
    return roles


def derive_holds(clips: dict[str, dict[str, Track]], route_id: str,
                 route_name: str) -> dict:
    """Derive a hold map from one or more clips of the same wall.

    Returns the same structure `io.load_holds` returns, `_poly` included, plus a
    `limitation` string the caller should surface in the evidence document.
    """
    spans: list[DwellSpan] = []
    clip_ends: dict[str, int] = {}
    for clip in sorted(clips):
        tracks = clips[clip]
        spans.extend(find_dwell_spans(tracks, clip))
        clip_ends[clip] = int(tracks["hip"].time_ms[-1])

    clusters = [c for c in cluster_spans(spans) if _keep(c)]
    # Bottom-to-top, left-to-right — the convention holds.demo.json uses.
    clusters.sort(key=lambda c: (-_centroid(c)[1], _centroid(c)[0]))

    roles = _assign_roles(clusters, clip_ends)
    rects = _deoverlap([_rect(c) for c in clusters])

    holds = []
    for i, (cluster, role, poly) in enumerate(zip(clusters, roles, rects), start=1):
        cx, cy = _centroid(cluster)
        holds.append({
            "id": f"H{i}",
            "label": _label(cx, cy, role),
            "role": role,
            "polygon": poly,
            "_poly": np.asarray(poly, dtype=np.float32),
        })

    return {
        "route_id": route_id,
        "route_name": route_name,
        "note": "Polygons derived automatically from limb dwell clusters; not "
                "confirmed against the wall.",
        "derivation": {
            "method": "dwell-cluster",
            "clips": sorted(clips),
            "dwell_spans": len(spans),
            "clusters_kept": len(clusters),
            "thresholds": {
                "dwell_speed": DWELL_SPEED, "dwell_min_frames": DWELL_MIN_FRAMES,
                "dwell_min_visibility": DWELL_MIN_VIS,
                "cluster_radius": CLUSTER_RADIUS, "min_cluster_ms": MIN_CLUSTER_MS,
                "pad": PAD,
            },
        },
        "limitation": (
            f"Hold polygons were derived automatically from {len(spans)} limb dwell "
            f"intervals across {len(clips)} clip(s), yielding {len(clusters)} holds; "
            "they record where limbs came to rest, not detected holds. A hold nobody "
            "touched is absent, and a rest on a volume or smear is indistinguishable "
            "from a hold. Polygons are unconfirmed against the wall."
        ),
        "holds": holds,
    }


def write_holds(doc: dict, path: Path) -> Path:
    """Write the derived map without `_poly` (numpy is not JSON-serializable)."""
    payload = {k: v for k, v in doc.items() if k != "limitation"}
    payload["holds"] = [{k: v for k, v in hold.items() if k != "_poly"}
                        for hold in doc["holds"]]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return path
