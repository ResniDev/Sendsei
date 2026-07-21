"""Assemble contract-valid cv_evidence.json plus annotated evidence frames."""

from __future__ import annotations

import hashlib
import json
from itertools import zip_longest
from pathlib import Path

import cv2
import numpy as np

import contracts
from . import PIPELINE_VERSION
from . import timeline
from .contacts import ContactEvent
from .draw import POINT_NAMES, draw_hold, draw_outlined_text, draw_point
from .io import Track
from .metrics import phase_metrics
from .phases import PhaseSeg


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
    for hold in holds["holds"]:
        draw_hold(img, hold["id"], hold["_poly"])
    for name in POINT_NAMES:
        tr = tracks[name]
        if frame_index < len(tr.x) and not np.isnan(tr.x[frame_index]):
            draw_point(img, name, float(tr.x[frame_index]), float(tr.y[frame_index]))
    draw_outlined_text(img, frame_id, (10, 40))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), img)
    return True


def build_attempt(segs: list[PhaseSeg], tracks: dict[str, Track], attempt_letter: str,
                  duration_ms: int, video_url: str,
                  analysis_end_ms: int | None = None) -> dict:
    metrics_by_phase = {seg.phase_id: phase_metrics(seg, attempt_letter, tracks["hip"])
                        for seg in segs}
    flags_by_phase, key_moments = timeline.build_flags(segs, tracks, metrics_by_phase)
    phases = []
    for seg in segs:
        sample = _landmark_sample(tracks, (seg.start_ms + seg.end_ms) // 2)
        phases.append({
            "phase_id": seg.phase_id,
            "label": seg.label,
            "start_ms": seg.start_ms,
            "end_ms": seg.end_ms,
            "contacts": [_contract_contact(e) for e in seg.contacts],
            "established": [{"limb": limb, "hold_id": hold} for limb, hold in seg.established],
            "released": [{"limb": limb, "hold_id": hold} for limb, hold in seg.released],
            "landmarks": [sample] if sample else [],
            "metrics": metrics_by_phase[seg.phase_id],
            "flags": flags_by_phase.get(seg.phase_id, []),
            "evidence_quality": seg.evidence_quality,
            "low_quality_reasons": seg.low_quality_reasons,
        })
    payload = {"video_url": video_url, "duration_ms": duration_ms, "phases": phases,
               "key_moments": key_moments}
    if analysis_end_ms is not None and analysis_end_ms != duration_ms:
        payload["analysis_end_ms"] = analysis_end_ms
    return payload


def build_evidence_frames(segs: list[PhaseSeg], tracks: dict[str, Track], holds: dict,
                          video_path: Path, attempt: str, attempt_letter: str,
                          out_dir: Path, fps: float,
                          flags_by_phase: dict[str, list[dict]] | None = None) -> list[dict]:
    video = cv2.VideoCapture(str(video_path))
    frames = []
    seen_ids: set[str] = set()

    def _add(time_ms: int, phase_id: str, caption: str) -> None:
        frame_index = int(round(time_ms * fps / 1000))
        frame_id = f"{attempt_letter}-{frame_index:04d}"
        if frame_id in seen_ids:
            return
        rel = f"frames/{frame_id}.png"
        if not _draw_frame(video, frame_index, tracks, holds, frame_id, out_dir / rel):
            return
        seen_ids.add(frame_id)
        sample = _landmark_sample(tracks, time_ms)
        visible = list(sample["points"].keys()) if sample else []
        frames.append({
            "frame_id": frame_id, "attempt": attempt, "phase_id": phase_id,
            "time_ms": time_ms, "image_url": rel,
            "caption": caption, "visible_landmarks": visible,
        })

    for seg in segs:
        mid_ms = (seg.start_ms + seg.end_ms) // 2
        _add(mid_ms, seg.phase_id, f"{seg.label} ({seg.evidence_quality} evidence)")
        for flag in (flags_by_phase or {}).get(seg.phase_id, []):
            limbs = ", ".join(limb.replace("_", " ") for limb in flag["limbs"])
            holds_txt = ", ".join(flag["hold_ids"])
            detail = f" {limbs}" + (f" on {holds_txt}" if holds_txt else "") if limbs else ""
            _add(flag["window"]["start_ms"], seg.phase_id,
                 f"{seg.phase_id}: {flag['kind']}{detail} "
                 f"({flag['evidence_quality']} evidence)")
    video.release()
    return frames


def _interleave_frames(failed_frames: list[dict], reference_frames: list[dict]) -> list[dict]:
    """Alternate the two attempts' frames, in order, starting with the failed one.

    Downstream the reviewer only receives the first 12 images. Concatenating
    (failed + reference) sends a full 12 failed frames and zero reference
    frames, which makes cross-attempt comparison impossible for the model.
    """
    merged: list[dict] = []
    for pair in zip_longest(failed_frames, reference_frames):
        merged.extend(frame for frame in pair if frame is not None)
    return merged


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
        "evidence_frames": _interleave_frames(failed_frames, reference_frames),
        "limitations": limitations,
    }
    stamp_hash(doc)
    contracts.CvEvidence.model_validate(doc)  # raise before writing anything invalid
    return doc


def stamp_hash(doc: dict) -> dict:
    """Set `evidence_hash` to the sha256 of the document's canonical JSON
    (hash field excluded). Callers that mutate the document afterwards
    (e.g. the worker rewriting frame URLs) must re-stamp before writing."""
    doc.pop("evidence_hash", None)
    payload = json.dumps(doc, sort_keys=True, separators=(",", ":")).encode("utf-8")
    doc["evidence_hash"] = f"sha256:{hashlib.sha256(payload).hexdigest()}"
    return doc


def write(doc: dict, out_dir: Path) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "cv_evidence.json"
    path.write_text(json.dumps(doc, indent=2), encoding="utf-8")
    return path
