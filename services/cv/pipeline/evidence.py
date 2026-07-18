"""Assemble contract-valid cv_evidence.json plus annotated evidence frames."""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np

import contracts
from . import PIPELINE_VERSION
from .contacts import ContactEvent
from .io import Track
from .metrics import phase_metrics
from .phases import PhaseSeg

POINT_NAMES = ("left_hand", "right_hand", "left_foot", "right_foot", "hip")
HOLD_COLOR = (60, 200, 255)
POINT_COLOR = {"left_hand": (0, 220, 0), "right_hand": (0, 220, 0),
               "left_foot": (255, 220, 0), "right_foot": (255, 220, 0),
               "hip": (255, 255, 255)}


def _contract_contact(e: ContactEvent) -> dict:
    return {"limb": e.limb, "hold_id": e.hold_id, "confidence": e.confidence, "status": e.status}


def _landmark_sample(tracks: dict[str, Track], t_ms: int) -> dict | None:
    idx = int(np.argmin(np.abs(tracks["hip"].time_ms - t_ms)))
    points = {}
    for name in POINT_NAMES:
        tr = tracks[name]
        if np.isnan(tr.x[idx]):
            continue
        points[name] = {"x": round(float(tr.x[idx]), 4), "y": round(float(tr.y[idx]), 4),
                        "visibility": round(float(tr.visibility[idx]), 3)}
    return {"time_ms": int(tracks["hip"].time_ms[idx]), "points": points} if points else None


def _draw_frame(video: cv2.VideoCapture, frame_index: int, tracks: dict[str, Track],
                holds: dict, frame_id: str, out_path: Path) -> bool:
    video.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
    ok, img = video.read()
    if not ok:
        return False
    h, w = img.shape[:2]
    for hold in holds["holds"]:
        pts = (hold["_poly"] * [w, h]).astype(int)
        cv2.polylines(img, [pts], True, HOLD_COLOR, 2)
        cv2.putText(img, hold["id"], tuple(pts[0]), cv2.FONT_HERSHEY_SIMPLEX, 0.6, HOLD_COLOR, 2)
    for name in POINT_NAMES:
        tr = tracks[name]
        if frame_index < len(tr.x) and not np.isnan(tr.x[frame_index]):
            p = (int(tr.x[frame_index] * w), int(tr.y[frame_index] * h))
            cv2.circle(img, p, 7, POINT_COLOR[name], -1)
    cv2.putText(img, frame_id, (10, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 0, 0), 5)
    cv2.putText(img, frame_id, (10, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (255, 255, 255), 2)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), img)
    return True


def build_attempt(segs: list[PhaseSeg], tracks: dict[str, Track], attempt_letter: str,
                  duration_ms: int, video_url: str) -> dict:
    phases = []
    for seg in segs:
        sample = _landmark_sample(tracks, (seg.start_ms + seg.end_ms) // 2)
        phases.append({
            "phase_id": seg.phase_id,
            "label": seg.label,
            "start_ms": seg.start_ms,
            "end_ms": seg.end_ms,
            "contacts": [_contract_contact(e) for e in seg.contacts],
            "landmarks": [sample] if sample else [],
            "metrics": phase_metrics(seg, attempt_letter, tracks["hip"]),
            "evidence_quality": seg.evidence_quality,
            "low_quality_reasons": seg.low_quality_reasons,
        })
    return {"video_url": video_url, "duration_ms": duration_ms, "phases": phases}


def build_evidence_frames(segs: list[PhaseSeg], tracks: dict[str, Track], holds: dict,
                          video_path: Path, attempt: str, attempt_letter: str,
                          out_dir: Path, fps: float) -> list[dict]:
    video = cv2.VideoCapture(str(video_path))
    frames = []
    for seg in segs:
        mid_ms = (seg.start_ms + seg.end_ms) // 2
        frame_index = int(round(mid_ms * fps / 1000))
        frame_id = f"{attempt_letter}-{frame_index:04d}"
        rel = f"frames/{frame_id}.png"
        if not _draw_frame(video, frame_index, tracks, holds, frame_id, out_dir / rel):
            continue
        sample = _landmark_sample(tracks, mid_ms)
        visible = list(sample["points"].keys()) if sample else []
        frames.append({
            "frame_id": frame_id, "attempt": attempt, "phase_id": seg.phase_id,
            "time_ms": mid_ms, "image_url": rel,
            "caption": f"{seg.label} ({seg.evidence_quality} evidence)",
            "visible_landmarks": visible,
        })
    video.release()
    return frames


def assemble(holds: dict, reference_attempt: dict, reference_frames: list[dict],
             failed_attempt: dict | None, failed_frames: list[dict],
             limitations: list[str]) -> dict:
    route = {"id": holds["route_id"], "name": holds["route_name"],
             "holds": [{k: hold[k] for k in ("id", "label", "polygon", "role")}
                       for hold in holds["holds"]]}
    if failed_attempt is None:
        # Placeholder so the document validates while the failed clip is missing.
        failed_attempt = reference_attempt
        failed_frames = []
        limitations = limitations + [
            "The failed attempt has not been recorded yet; the failed slot duplicates "
            "the reference attempt as a development placeholder.",
        ]
    doc = {
        "contract_version": contracts.CONTRACT_VERSION,
        "pipeline_version": PIPELINE_VERSION,
        "route": route,
        "attempts": {"failed": failed_attempt, "reference": reference_attempt},
        "divergence_candidates": [],
        "evidence_frames": failed_frames + reference_frames,
        "limitations": limitations,
    }
    contracts.CvEvidence.model_validate(doc)  # raise before writing anything invalid
    return doc


def write(doc: dict, out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "cv_evidence.json"
    path.write_text(json.dumps(doc, indent=2))
    return path
