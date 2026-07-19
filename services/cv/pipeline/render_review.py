"""Render the Sendsei "game review" reel from cv_evidence.json + the video.

Chess.com-style single-attempt review: the original clip with hold polygons
(holds under an active contact are highlighted), the per-phase landmark
sample, a bottom timeline strip (progress fill, phase ticks, flag pins,
key-moment pins, playhead, contact-state line), event banner cards with the
flag's annotated evidence frame inset while the playhead is inside a flag
window, and a freeze at `analysis_end_ms` quoting the top-out limitation.

This module is strictly read-only over the evidence document. Every string
it renders comes from fields the pipeline already emitted (kinds, limbs,
hold IDs, metric values, evidence quality, contact status, limitations) or
is fixed UI chrome. It does NOT claim: force, injury, causality, difficulty,
advice, or anything else outside the evidence JSON. Landmark points are the
per-phase sample stored in the JSON (one per phase), not a per-frame
skeleton.

Usage:
    python -m pipeline.render_review --evidence out/cv_evidence.json \
        --video spike/sucessTrim_norm.mp4 --out out/review_reel.mp4 [--intro]
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

from .draw import POINT_NAMES, draw_hold, draw_point
from .timeline import FLAG_PRIORITY

FPS_FALLBACK = 30.0
STRIP_H = 180              # bottom UI strip height (px); auto +1 if total height is odd
SIDE_MARGIN = 24           # timeline bar left/right margin (px)
BAR_TOP = 64               # bar top, relative to strip top (px)
BAR_H = 30
BAR_FILL_ALPHA = 0.30      # progress fill left of the playhead
TICK_LABEL_MIN_PX = 34     # label a phase on the bar only if it spans this many px
PIN_RADIUS = 7
KEY_PIN_RADIUS = 12
KEY_PIN_GAP = 2            # min horizontal clearance between key pins (px)
BANNER_MIN_MS = 1200       # a flag banner stays up at least this long
BANNER_H = 62              # per banner card (px)
MAX_BANNERS = 2            # concurrent banner cards, highest priority first
FADE_MS = 150              # banner/inset fade in/out duration
INSET_W = 190              # evidence-frame inset width (px)
FREEZE_SECONDS = 2.0       # hold on the last analyzed frame at analysis_end_ms
INTRO_SECONDS = 3.0
STRIP_BG = (24, 20, 18)
BAR_BG = (58, 52, 48)
PHASE_ALT_BG = (74, 66, 60)   # alternate phase shading on the bar
PLAYHEAD_COLOR = (255, 255, 255)
CARD_BG = (30, 26, 22)
CARD_ALPHA = 0.82
CONFIRMED_HOLD_COLOR = (0, 220, 0)     # hold outline while a confirmed contact is on it
TENTATIVE_HOLD_COLOR = (200, 200, 255)  # candidate/uncertain contacts

# One fixed glyph + BGR color per flag kind (pins and banner accents).
KIND_STYLE: dict[str, dict] = {
    "crux_candidate": {"glyph": "*", "color": (60, 60, 235)},
    "regrab": {"glyph": "R", "color": (0, 165, 255)},
    "high_sway": {"glyph": "S", "color": (230, 100, 200)},
    "long_dwell": {"glyph": "D", "color": (0, 215, 255)},
    "quick_execution": {"glyph": "Q", "color": (255, 200, 80)},
    "low_visibility": {"glyph": "V", "color": (160, 160, 160)},
}
FALLBACK_STYLE = {"glyph": "?", "color": (200, 200, 200)}

QUALITY_COLOR = {"high": (90, 200, 90), "medium": (0, 190, 255),
                 "low": (70, 70, 230), "insufficient": (140, 140, 140)}

LIMB_ABBREV = {"left_hand": "LH", "right_hand": "RH",
               "left_foot": "LF", "right_foot": "RF"}

# Units rendered after a metric value; suffixes not listed render bare.
METRIC_UNIT_TEXT = {"ms": " ms"}

_ASCII_MAP = str.maketrans({"→": "->", "—": "-", "–": "-", "·": ".", "…": "..."})


def _ascii(text: str) -> str:
    """Hershey fonts are ASCII-only; map common punctuation, replace the rest."""
    return text.translate(_ASCII_MAP).encode("ascii", "replace").decode("ascii")


def _fmt_value(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else f"{value:g}"


def _outlined(img: np.ndarray, text: str, org: tuple[int, int], scale: float,
              thickness: int = 1, color: tuple[int, int, int] = (255, 255, 255)) -> None:
    """Outline by offsetting same-thickness black copies: putText's character
    advance depends on thickness, so a thicker black pass would drift right
    on long strings (draw.draw_outlined_text is only safe for short IDs)."""
    x, y = org
    for dx, dy in ((-2, 0), (2, 0), (0, -2), (0, 2), (-1, -1), (1, -1), (-1, 1), (1, 1)):
        cv2.putText(img, text, (x + dx, y + dy), cv2.FONT_HERSHEY_SIMPLEX,
                    scale, (0, 0, 0), thickness)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, color, thickness)


@dataclass(frozen=True)
class Banner:
    """One flag's on-screen card: precomputed window, text, and accent color."""

    show_start_ms: int
    show_end_ms: int
    priority: float
    color: tuple[int, int, int]
    lines: tuple[str, ...]
    frame_id: str | None = None   # annotated evidence frame to inset, if one exists


def _metric_line(flag: dict, metrics_by_id: dict[str, dict]) -> str:
    parts = []
    for mid in flag.get("metric_ids", [])[:3]:
        m = metrics_by_id.get(mid)
        if m is None:
            continue
        suffix = mid.rsplit("-", 1)[-1]
        parts.append(f"{suffix} {_fmt_value(m['value'])}"
                     f"{METRIC_UNIT_TEXT.get(m.get('unit', ''), '')}")
    return " | ".join(parts)


def _build_banners(phases: list[dict],
                   frames_by_moment: dict[tuple[str, int], list[dict]]) -> list[Banner]:
    banners = []
    for phase in phases:
        metrics_by_id = {m["id"]: m for m in phase.get("metrics", [])}
        for flag in phase.get("flags", []):
            window = flag.get("window", {})
            start = int(window.get("start_ms", phase["start_ms"]))
            end = int(window.get("end_ms", phase["end_ms"]))
            limbs = ", ".join(limb.replace("_", " ") for limb in flag.get("limbs", []))
            holds_txt = ", ".join(flag.get("hold_ids", []))
            head = f"{phase['phase_id']} | {flag['kind']}"
            if limbs:
                head += f" | {limbs}" + (f" on {holds_txt}" if holds_txt else "")
            elif holds_txt:
                head += f" | {holds_txt}"
            head += f" | {flag.get('evidence_quality', 'insufficient')} evidence"
            lines = [_ascii(head)]
            metric_line = _metric_line(flag, metrics_by_id)
            if metric_line:
                lines.append(_ascii(metric_line))
            style = KIND_STYLE.get(flag["kind"], FALLBACK_STYLE)
            frame_id = next(
                (ef["frame_id"]
                 for ef in frames_by_moment.get((phase["phase_id"], start), [])
                 if f": {flag['kind']}" in ef.get("caption", "")), None)
            banners.append(Banner(
                show_start_ms=start,
                show_end_ms=max(end, start + BANNER_MIN_MS),
                priority=FLAG_PRIORITY.get(flag["kind"], 0.0),
                color=style["color"],
                lines=tuple(lines),
                frame_id=frame_id))
    return sorted(banners, key=lambda b: (b.show_start_ms, -b.priority, b.lines))


@dataclass
class ReviewLayout:
    """Everything derived once from the evidence document."""

    width: int
    height: int          # video height; the strip sits below
    strip_h: int
    span_ms: int         # timeline width in ms (analysis_end_ms or duration)
    phases: list[dict]
    hold_polys: list[tuple[str, np.ndarray]]
    banners: list[Banner]
    pins: list[dict]     # flags: {time_ms, kind}
    key_pins: list[dict]  # key moments: {time_ms, kind, rank, px}
    topout_caption: list[str]
    evidence_dir: Path | None = None
    inset_cache: dict[str, np.ndarray | None] = field(default_factory=dict)

    def x_at(self, t_ms: float) -> int:
        frac = min(max(t_ms, 0), self.span_ms) / self.span_ms
        return SIDE_MARGIN + int(round(frac * (self.width - 2 * SIDE_MARGIN)))

    def phase_at(self, t_ms: int) -> dict | None:
        for phase in self.phases:
            if phase["start_ms"] <= t_ms < phase["end_ms"]:
                return phase
        return self.phases[-1] if self.phases else None


def _wrap(text: str, max_chars: int) -> list[str]:
    lines, line = [], ""
    for word in text.split():
        cand = f"{line} {word}".strip()
        if len(cand) > max_chars and line:
            lines.append(line)
            line = word
        else:
            line = cand
    if line:
        lines.append(line)
    return lines


def build_layout(doc: dict, attempt_key: str, width: int, height: int,
                 evidence_dir: Path | None = None) -> ReviewLayout:
    attempt = doc["attempts"][attempt_key]
    phases = attempt.get("phases", [])
    duration = int(attempt.get("duration_ms", 0))
    span = int(attempt.get("analysis_end_ms", duration)) or max(duration, 1)

    hold_polys = [(h["id"], np.asarray(h["polygon"], dtype=np.float32))
                  for h in doc.get("route", {}).get("holds", [])]

    frames_by_moment: dict[tuple[str, int], list[dict]] = {}
    for ef in doc.get("evidence_frames", []):
        if ef.get("attempt") == attempt_key:
            frames_by_moment.setdefault(
                (ef["phase_id"], int(ef["time_ms"])), []).append(ef)

    pins, key_pins = [], []
    key_by_pos = {(km["phase_id"], km["kind"]): km
                  for km in attempt.get("key_moments", [])}
    for phase in phases:
        for flag in phase.get("flags", []):
            t = int(flag.get("window", {}).get("start_ms", phase["start_ms"]))
            km = key_by_pos.get((phase["phase_id"], flag["kind"]))
            if km is not None and int(km["time_ms"]) == t:
                key_pins.append({"time_ms": t, "kind": flag["kind"], "rank": km["rank"]})
            else:
                pins.append({"time_ms": t, "kind": flag["kind"]})

    caption: list[str] = []
    if "analysis_end_ms" in attempt:
        quoted = next((s for s in doc.get("limitations", []) if "top-out" in s.lower()),
                      f"Analysis ends at {span} ms.")
        caption = ["TOP-OUT - ANALYSIS ENDS"] + _wrap(_ascii(quoted), 54)

    strip_h = STRIP_H + ((height + STRIP_H) % 2)  # keep total height even for yuv420p
    layout = ReviewLayout(width=width, height=height, strip_h=strip_h, span_ms=span,
                          phases=phases, hold_polys=hold_polys,
                          banners=_build_banners(phases, frames_by_moment),
                          pins=pins, key_pins=key_pins, topout_caption=caption,
                          evidence_dir=evidence_dir)

    # De-collide key pins left-to-right: nudge later pins right by whole
    # diameters; a stem at draw time points back to the true timestamp.
    prev_px = None
    for pin in sorted(layout.key_pins, key=lambda p: (p["time_ms"], p["rank"])):
        px = layout.x_at(pin["time_ms"])
        if prev_px is not None and px < prev_px + 2 * KEY_PIN_RADIUS + KEY_PIN_GAP:
            px = prev_px + 2 * KEY_PIN_RADIUS + KEY_PIN_GAP
        pin["px"] = px
        prev_px = px
    return layout


def _inset_image(layout: ReviewLayout, frame_id: str) -> np.ndarray | None:
    """Load + downscale an evidence frame once; None if it is not on disk."""
    if frame_id not in layout.inset_cache:
        img = None
        if layout.evidence_dir is not None:
            path = layout.evidence_dir / "frames" / f"{frame_id}.png"
            if path.is_file():
                raw = cv2.imread(str(path))
                if raw is not None:
                    h = int(round(raw.shape[0] * INSET_W / raw.shape[1]))
                    img = cv2.resize(raw, (INSET_W, h), interpolation=cv2.INTER_AREA)
        layout.inset_cache[frame_id] = img
    return layout.inset_cache[frame_id]


def _draw_base(img: np.ndarray, layout: ReviewLayout, phase: dict | None) -> None:
    for hold_id, poly in layout.hold_polys:
        draw_hold(img, hold_id, poly)
    if phase is not None:
        h, w = img.shape[:2]
        polys = dict(layout.hold_polys)
        for contact in phase.get("contacts", []):
            poly = polys.get(contact.get("hold_id"))
            if poly is None:
                continue
            color = (CONFIRMED_HOLD_COLOR if contact.get("status") == "confirmed"
                     else TENTATIVE_HOLD_COLOR)
            pts = (poly * [w, h]).astype(int)
            cv2.polylines(img, [pts], True, color, 3)
    samples = (phase or {}).get("landmarks") or []
    if samples:
        points = samples[0].get("points", {})
        for name in POINT_NAMES:
            p = points.get(name)
            if p and math.isfinite(p["x"]) and math.isfinite(p["y"]):
                draw_point(img, name, p["x"], p["y"])
        _outlined(img, f"pose sample @ {samples[0].get('time_ms', 0)} ms",
                  (10, layout.height - 16), scale=0.5)


def _draw_banners(img: np.ndarray, layout: ReviewLayout, t_ms: int) -> None:
    active = [b for b in layout.banners if b.show_start_ms <= t_ms < b.show_end_ms]
    active.sort(key=lambda b: (-b.priority, b.show_start_ms, b.lines))
    active = active[:MAX_BANNERS]
    x0, x1 = SIDE_MARGIN, layout.width - SIDE_MARGIN
    y_bottom = layout.height - 44

    def _ramp(banner: Banner) -> float:
        up = (t_ms - banner.show_start_ms) / FADE_MS
        down = (banner.show_end_ms - t_ms) / FADE_MS
        return max(0.0, min(1.0, up, down))

    for banner in active:
        ramp = _ramp(banner)
        y0, y1 = y_bottom - BANNER_H, y_bottom
        roi = img[y0:y1, x0:x1]
        card = np.full_like(roi, CARD_BG)
        cv2.rectangle(card, (0, 0), (6, y1 - y0), banner.color, -1)
        alpha = CARD_ALPHA * ramp
        cv2.addWeighted(card, alpha, roi, 1 - alpha, 0, dst=roi)
        text_color = tuple(int(235 * ramp) for _ in range(3))
        for i, line in enumerate(banner.lines):
            cv2.putText(img, line, (x0 + 18, y0 + 26 + i * 24),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.52, text_color, 1)
        y_bottom = y0 - 10

    # Evidence-frame inset for the highest-priority active banner.
    for banner in active:
        if banner.frame_id is None:
            continue
        inset = _inset_image(layout, banner.frame_id)
        if inset is None:
            break
        ih, iw = inset.shape[:2]
        ix1, iy1 = layout.width - SIDE_MARGIN, y_bottom - 6
        ix0, iy0 = ix1 - iw, iy1 - ih
        if iy0 < 0:
            break
        ramp = _ramp(banner)
        roi = img[iy0:iy1, ix0:ix1]
        cv2.addWeighted(inset, ramp, roi, 1 - ramp, 0, dst=roi)
        border = tuple(int(245 * ramp) for _ in range(3))
        cv2.rectangle(img, (ix0, iy0), (ix1 - 1, iy1 - 1), border, 2)
        break


def _contact_state_line(phase: dict | None) -> str:
    if not phase:
        return ""
    parts = []
    order = {limb: i for i, limb in enumerate(LIMB_ABBREV)}
    contacts = sorted(phase.get("contacts", []),
                      key=lambda c: (order.get(c.get("limb"), 9), c.get("hold_id", "")))
    for contact in contacts:
        abbrev = LIMB_ABBREV.get(contact.get("limb"))
        hold = contact.get("hold_id")
        if abbrev and hold:
            mark = "" if contact.get("status") == "confirmed" else "?"
            parts.append(f"{abbrev}:{hold}{mark}")
    return " ".join(parts)


def _draw_strip(canvas: np.ndarray, layout: ReviewLayout, t_ms: int) -> None:
    top = layout.height
    canvas[top:] = STRIP_BG
    w = layout.width
    phase = layout.phase_at(t_ms)

    if phase is not None:
        header = _ascii(f"{phase['phase_id']} | {phase['label']}")
        cv2.putText(canvas, header, (SIDE_MARGIN, top + 38),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.72, (235, 235, 235), 2)
        quality = phase.get("evidence_quality", "insufficient")
        badge = quality.upper()
        (tw, th), _ = cv2.getTextSize(badge, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
        bx1 = w - SIDE_MARGIN
        bx0 = bx1 - tw - 20
        cv2.rectangle(canvas, (bx0, top + 16), (bx1, top + 16 + th + 16),
                      QUALITY_COLOR.get(quality, QUALITY_COLOR["insufficient"]), -1)
        cv2.putText(canvas, badge, (bx0 + 10, top + 16 + th + 8),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, (20, 20, 20), 2)

    # Timeline bar: alternating phase shading, progress fill, boundary ticks.
    bar_y0, bar_y1 = top + BAR_TOP, top + BAR_TOP + BAR_H
    playhead_x = layout.x_at(t_ms)
    cv2.rectangle(canvas, (SIDE_MARGIN, bar_y0), (w - SIDE_MARGIN, bar_y1), BAR_BG, -1)
    for i, ph in enumerate(layout.phases):
        px0, px1 = layout.x_at(ph["start_ms"]), layout.x_at(min(ph["end_ms"], layout.span_ms))
        if i % 2 == 1:
            cv2.rectangle(canvas, (px0, bar_y0), (px1, bar_y1), PHASE_ALT_BG, -1)
    if playhead_x > SIDE_MARGIN:
        roi = canvas[bar_y0:bar_y1, SIDE_MARGIN:playhead_x]
        fill = np.full_like(roi, (255, 255, 255))
        cv2.addWeighted(fill, BAR_FILL_ALPHA, roi, 1 - BAR_FILL_ALPHA, 0, dst=roi)
    for ph in layout.phases:
        px0 = layout.x_at(ph["start_ms"])
        px1 = layout.x_at(min(ph["end_ms"], layout.span_ms))
        cv2.line(canvas, (px0, bar_y0 - 4), (px0, bar_y1 + 4), (120, 112, 104), 1)
        if px1 - px0 >= TICK_LABEL_MIN_PX:
            cv2.putText(canvas, ph["phase_id"], (px0 + 3, bar_y1 + 22),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.42, (180, 176, 170), 1)

    for pin in layout.pins:
        style = KIND_STYLE.get(pin["kind"], FALLBACK_STYLE)
        cx, cy = layout.x_at(pin["time_ms"]), (bar_y0 + bar_y1) // 2
        cv2.circle(canvas, (cx, cy), PIN_RADIUS, style["color"], -1)
        cv2.circle(canvas, (cx, cy), PIN_RADIUS, (20, 20, 20), 1)
        cv2.putText(canvas, style["glyph"], (cx - 4, cy + 4),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.36, (20, 20, 20), 1)

    for pin in layout.key_pins:
        style = KIND_STYLE.get(pin["kind"], FALLBACK_STYLE)
        cx, cy = pin.get("px", layout.x_at(pin["time_ms"])), bar_y0 - 16
        true_x = layout.x_at(pin["time_ms"])
        if true_x != cx:
            cv2.line(canvas, (true_x, bar_y0 - 2), (cx, cy + KEY_PIN_RADIUS - 2),
                     (200, 196, 190), 1)
        cv2.circle(canvas, (cx, cy), KEY_PIN_RADIUS, style["color"], -1)
        cv2.circle(canvas, (cx, cy), KEY_PIN_RADIUS, (245, 245, 245), 2)
        cv2.putText(canvas, str(pin["rank"]), (cx - 5, cy + 6),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (20, 20, 20), 2)

    cv2.line(canvas, (playhead_x, bar_y0 - 8), (playhead_x, bar_y1 + 8), PLAYHEAD_COLOR, 2)

    state_line = _contact_state_line(phase)
    if state_line:
        cv2.putText(canvas, state_line, (SIDE_MARGIN, top + layout.strip_h - 14),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (200, 196, 190), 1)
    time_txt = f"{t_ms / 1000:.1f}s / {layout.span_ms / 1000:.1f}s"
    cv2.putText(canvas, time_txt, (w - SIDE_MARGIN - 130, top + layout.strip_h - 14),
                cv2.FONT_HERSHEY_SIMPLEX, 0.5, (180, 176, 170), 1)


def compose_frame(img: np.ndarray, layout: ReviewLayout, t_ms: int) -> np.ndarray:
    canvas = np.zeros((layout.height + layout.strip_h, layout.width, 3), dtype=np.uint8)
    canvas[:layout.height] = img
    _draw_base(canvas[:layout.height], layout, layout.phase_at(t_ms))
    _draw_banners(canvas[:layout.height], layout, t_ms)
    _draw_strip(canvas, layout, t_ms)
    return canvas


def _intro_frame(doc: dict, attempt_key: str, layout: ReviewLayout) -> np.ndarray:
    canvas = np.full((layout.height + layout.strip_h, layout.width, 3),
                     STRIP_BG, dtype=np.uint8)
    attempt = doc["attempts"][attempt_key]
    y = layout.height // 3
    _outlined(canvas, "ATTEMPT REVIEW", (SIDE_MARGIN, y), scale=1.0, thickness=2)
    y += 54
    for line in _wrap(_ascii(doc.get("route", {}).get("name", "")), 34):
        _outlined(canvas, line, (SIDE_MARGIN, y), scale=0.8, thickness=2)
        y += 42
    y += 24
    _outlined(canvas, "Key moments (mechanical ranking):", (SIDE_MARGIN, y), scale=0.6)
    y += 36
    for km in attempt.get("key_moments", []):
        style = KIND_STYLE.get(km["kind"], FALLBACK_STYLE)
        cv2.circle(canvas, (SIDE_MARGIN + 12, y - 8), 11, style["color"], -1)
        cv2.putText(canvas, str(km["rank"]), (SIDE_MARGIN + 7, y - 2),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (20, 20, 20), 2)
        text = _ascii(f"{km['kind']} - {km['phase_id']} at {km['time_ms'] / 1000:.1f}s")
        cv2.putText(canvas, text, (SIDE_MARGIN + 34, y),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (235, 235, 235), 1)
        y += 36
    version = f"{doc.get('pipeline_version', '')} | contract {doc.get('contract_version', '')}"
    cv2.putText(canvas, version, (SIDE_MARGIN, layout.height + layout.strip_h - 20),
                cv2.FONT_HERSHEY_SIMPLEX, 0.5, (150, 146, 140), 1)
    return canvas


def _freeze_frame(base: np.ndarray, layout: ReviewLayout) -> np.ndarray:
    frame = base.copy()
    if not layout.topout_caption:
        return frame
    lines = layout.topout_caption
    line_h, pad = 30, 18
    box_h = pad * 2 + line_h * len(lines)
    y1 = layout.height - 30
    y0 = y1 - box_h
    x0, x1 = SIDE_MARGIN, layout.width - SIDE_MARGIN
    roi = frame[y0:y1, x0:x1]
    card = np.full_like(roi, CARD_BG)
    cv2.addWeighted(card, CARD_ALPHA, roi, 1 - CARD_ALPHA, 0, dst=roi)
    for i, line in enumerate(lines):
        scale, color = (0.7, (235, 235, 235)) if i == 0 else (0.52, (200, 198, 194))
        cv2.putText(frame, line, (x0 + 16, y0 + pad + 22 + i * line_h),
                    cv2.FONT_HERSHEY_SIMPLEX, scale, color, 2 if i == 0 else 1)
    return frame


def render(evidence_path: Path, video_path: Path, out_path: Path,
           attempt_key: str = "reference", intro: bool = False) -> tuple[int, float]:
    """Render the reel; return (frames_written, fps)."""
    doc = json.loads(evidence_path.read_text(encoding="utf-8"))
    if attempt_key not in doc.get("attempts", {}):
        raise SystemExit(f"attempt '{attempt_key}' not present in {evidence_path}")

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise SystemExit(f"cannot open video: {video_path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or FPS_FALLBACK
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    layout = build_layout(doc, attempt_key, width, height,
                          evidence_dir=evidence_path.parent)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-y", "-v", "error",
           "-f", "rawvideo", "-pix_fmt", "bgr24",
           "-s", f"{width}x{height + layout.strip_h}", "-r", f"{fps:g}", "-i", "-",
           "-c:v", "libx264", "-preset", "medium", "-crf", "20",
           "-pix_fmt", "yuv420p", "-movflags", "+faststart",
           "-fflags", "+bitexact", "-flags:v", "+bitexact", "-map_metadata", "-1",
           str(out_path)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    written = 0

    def _emit(frame: np.ndarray) -> None:
        nonlocal written
        proc.stdin.write(frame.tobytes())
        written += 1

    try:
        if intro:
            intro_img = _intro_frame(doc, attempt_key, layout)
            for _ in range(int(round(INTRO_SECONDS * fps))):
                _emit(intro_img)

        last_composed: np.ndarray | None = None
        idx = 0
        while True:
            ok, img = cap.read()
            if not ok:
                break
            t_ms = int(round(idx * 1000 / fps))
            if t_ms > layout.span_ms:
                break
            last_composed = compose_frame(img, layout, min(t_ms, layout.span_ms))
            _emit(last_composed)
            idx += 1

        if last_composed is not None and layout.topout_caption:
            freeze = _freeze_frame(last_composed, layout)
            for _ in range(int(round(FREEZE_SECONDS * fps))):
                _emit(freeze)
    finally:
        cap.release()
        proc.stdin.close()
        if proc.wait() != 0:
            raise SystemExit(f"ffmpeg exited with {proc.returncode}")
    return written, fps


def main() -> None:
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--evidence", type=Path, required=True)
    ap.add_argument("--video", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--attempt", choices=("reference", "failed"), default="reference",
                    help="which attempt slot of the evidence document to render")
    ap.add_argument("--intro", action="store_true",
                    help="prepend a 3 s title card (route name + key moments)")
    args = ap.parse_args()

    written, fps = render(args.evidence, args.video, args.out,
                          attempt_key=args.attempt, intro=args.intro)
    print(f"Review reel: {written} frames @ {fps:g} fps "
          f"({written / fps:.1f} s) -> {args.out}")


if __name__ == "__main__":
    main()
