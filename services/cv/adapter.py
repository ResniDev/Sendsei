"""Compatibility boundary between mobile job v0.2 and Gabo's CV pipeline.

This module deliberately contains no pose/contact/phase logic. It converts the
confirmed phone route, invokes are handled by the worker, and packages already
computed attempt payloads without changing the deterministic core modules.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

CONTRACT_VERSION = "0.2.0"
PIPELINE_VERSION = "cv-0.2.0"


def route_map_to_holds(route_map: dict[str, Any], job_id: str) -> dict[str, Any]:
    if route_map.get("coordinate_space") != "normalized_display_upright":
        raise ValueError("route_map must use normalized_display_upright coordinates")
    target_color = route_map.get("target_color")
    if not isinstance(target_color, dict):
        raise ValueError("route_map must contain a confirmed target color")
    color_value = target_color.get("value")
    if (target_color.get("space") not in {None, "oklab"}
            or not isinstance(color_value, list) or len(color_value) != 3
            or not all(isinstance(value, (int, float)) for value in color_value)
            or not isinstance(target_color.get("display_hex"), str)
            or not isinstance(target_color.get("tolerance"), (int, float))):
        raise ValueError("route_map target_color is invalid")
    if route_map.get("strict_off_color") not in {None, True}:
        raise ValueError("route_map must enforce strict off-color exclusion")
    if not isinstance(route_map.get("confirmed_at"), str) or not route_map["confirmed_at"].strip():
        raise ValueError("route_map must record when the route was confirmed")
    source_holds = route_map.get("holds")
    if not isinstance(source_holds, list) or not source_holds:
        raise ValueError("route_map must contain at least one confirmed hold")
    holds = []
    seen: set[str] = set()
    for index, source in enumerate(source_holds, 1):
        hold_id = str(source.get("id", "")).strip()
        polygon = source.get("polygon")
        if not hold_id or hold_id in seen:
            raise ValueError("hold IDs must be non-empty and unique")
        if not isinstance(polygon, list) or len(polygon) < 3:
            raise ValueError(f"hold {hold_id}: polygon must contain at least three points")
        normalized = []
        for point in polygon:
            if not isinstance(point, list) or len(point) != 2 or not all(isinstance(value, (int, float)) for value in point):
                raise ValueError(f"hold {hold_id}: invalid polygon point")
            x, y = float(point[0]), float(point[1])
            if not (0 <= x <= 1 and 0 <= y <= 1):
                raise ValueError(f"hold {hold_id}: polygon coordinates must be normalized")
            normalized.append([x, y])
        seen.add(hold_id)
        holds.append({
            "id": hold_id,
            "label": source.get("label") or f"Hold {index}",
            "role": source.get("role") or "unknown",
            "polygon": normalized,
            "route_membership": source.get("membership", "target_color"),
            "confirmation_source": "user_confirmed",
            **({"color": source["color"]} if source.get("color") else {}),
        })
    return {"route_id": f"job-{job_id}", "route_name": "Confirmed mobile route", "holds": holds}


def write_holds(route_map: dict[str, Any], job_id: str, path: Path) -> dict[str, Any]:
    holds = route_map_to_holds(route_map, job_id)
    path.write_text(json.dumps(holds, sort_keys=True, indent=2), encoding="utf-8")
    return holds


def _contact_states(attempt: dict[str, Any]) -> list[tuple[str, tuple[tuple[str, str], ...]]]:
    states = []
    for phase in attempt.get("phases", []):
        contacts = tuple(sorted((contact.get("limb", ""), contact.get("hold_id", ""))
                                for contact in phase.get("contacts", []) if contact.get("hold_id")))
        states.append((phase.get("phase_id", ""), contacts))
    return states


def align_contact_sequences(failed: dict[str, Any], reference: dict[str, Any]) -> list[dict[str, Any]]:
    """Deterministic order-preserving alignment outside the core CV engine."""
    left = _contact_states(failed)
    right = _contact_states(reference)
    width = len(right) + 1
    scores = [[0] * width for _ in range(len(left) + 1)]
    for i, (_, a) in enumerate(left, 1):
        for j, (_, b) in enumerate(right, 1):
            scores[i][j] = scores[i - 1][j - 1] + 1 if a == b else max(scores[i - 1][j], scores[i][j - 1])
    matched: set[int] = set()
    i, j = len(left), len(right)
    while i and j:
        if left[i - 1][1] == right[j - 1][1]:
            matched.add(i - 1); i -= 1; j -= 1
        elif scores[i - 1][j] >= scores[i][j - 1]: i -= 1
        else: j -= 1
    return [{
        "id": f"D-{index + 1}",
        "phase_id": phase_id,
        "failed_metric_ids": [],
        "reference_metric_ids": [],
        "reason": "The stable contact state does not appear in the aligned reference sequence.",
        "evidence_quality": "medium" if contacts else "low",
    } for index, (phase_id, contacts) in enumerate(left) if index not in matched]


def stamp_hash(document: dict[str, Any]) -> dict[str, Any]:
    document.pop("evidence_hash", None)
    canonical = json.dumps(document, sort_keys=True, separators=(",", ":")).encode("utf-8")
    document["evidence_hash"] = f"sha256:{hashlib.sha256(canonical).hexdigest()}"
    return document


def select_review_frames(document: dict[str, Any], limit: int = 12) -> list[dict[str, Any]]:
    """Select a bounded, deterministic and comparison-balanced image set for review.

    The LLM transport only attaches the first ``limit`` images. Production evidence
    stores failed frames first, so a plain slice can silently exclude every reference
    image. Rank important phases within each attempt, then alternate attempts while
    capacity remains.
    """
    if limit <= 0:
        return []
    attempts = document.get("attempts", {})
    priority: dict[str, dict[str, int]] = {"failed": {}, "reference": {}}

    def _prioritize(kind: str, phase_id: Any) -> None:
        if isinstance(phase_id, str) and phase_id and phase_id not in priority[kind]:
            priority[kind][phase_id] = len(priority[kind])

    for divergence in document.get("divergence_candidates", []):
        _prioritize("failed", divergence.get("phase_id"))
    for kind in ("failed", "reference"):
        attempt = attempts.get(kind, {})
        for moment in attempt.get("key_moments", []):
            _prioritize(kind, moment.get("phase_id"))

    ranked: dict[str, list[dict[str, Any]]] = {}
    for kind in ("failed", "reference"):
        frames = [frame for frame in document.get("evidence_frames", []) if frame.get("attempt") == kind]
        fallback = len(priority[kind]) + 1
        ranked[kind] = sorted(
            frames,
            key=lambda frame: (
                priority[kind].get(str(frame.get("phase_id", "")), fallback),
                int(frame.get("time_ms", 0)),
                str(frame.get("frame_id", "")),
            ),
        )

    selected: list[dict[str, Any]] = []
    while len(selected) < limit and any(ranked.values()):
        for kind in ("failed", "reference"):
            if ranked[kind] and len(selected) < limit:
                selected.append(ranked[kind].pop(0))
    return selected


def validate_v02(document: dict[str, Any]) -> None:
    """Validate the shared v0.2 envelope and every cross-document evidence ID."""
    if document.get("contract_version") != CONTRACT_VERSION:
        raise ValueError("adapter output must use contract v0.2.0")
    attempts = document.get("attempts")
    if not isinstance(attempts, dict) or "failed" not in attempts or set(attempts) - {"failed", "reference"}:
        raise ValueError("adapter output must contain failed and optional reference attempts")
    phase_ids: dict[str, set[str]] = {}
    metric_ids: set[str] = set()
    for kind, attempt in attempts.items():
        phases = attempt.get("phases") if isinstance(attempt, dict) else None
        if not isinstance(phases, list) or not phases:
            raise ValueError(f"{kind} attempt must contain at least one phase")
        phase_ids[kind] = {str(phase.get("phase_id", "")) for phase in phases}
        if "" in phase_ids[kind] or len(phase_ids[kind]) != len(phases):
            raise ValueError(f"{kind} attempt phase IDs must be non-empty and unique")
        for phase in phases:
            metric_ids.update(str(metric.get("id")) for metric in phase.get("metrics", []) if metric.get("id"))
    frame_ids: set[str] = set()
    for frame in document.get("evidence_frames", []):
        frame_id, kind = frame.get("frame_id"), frame.get("attempt")
        if not frame_id or frame_id in frame_ids or kind not in phase_ids or frame.get("phase_id") not in phase_ids[kind]:
            raise ValueError("evidence frame references an unknown or duplicate ID")
        frame_ids.add(frame_id)
    for divergence in document.get("divergence_candidates", []):
        if divergence.get("phase_id") not in phase_ids["failed"]:
            raise ValueError("divergence references an unknown failed phase")
        for metric_id in divergence.get("failed_metric_ids", []) + divergence.get("reference_metric_ids", []):
            if metric_id not in metric_ids:
                raise ValueError("divergence references an unknown metric")


def assemble_v02(holds: dict[str, Any], failed_attempt: dict[str, Any], failed_frames: list[dict[str, Any]],
                 reference_attempt: dict[str, Any] | None, reference_frames: list[dict[str, Any]],
                 route_map: dict[str, Any], limitations: list[str]) -> dict[str, Any]:
    route_holds = []
    for hold in holds["holds"]:
        route_holds.append({key: hold[key] for key in (
            "id", "label", "polygon", "role", "route_membership", "confirmation_source", "color"
        ) if key in hold})
    target_color = route_map["target_color"]
    route = {
        "id": holds["route_id"], "name": holds["route_name"], "holds": route_holds,
        "color_filter": {
            "display_hex": target_color["display_hex"],
            "oklab": target_color["value"],
            "tolerance": target_color["tolerance"],
            "strict_off_color": True,
            "confirmed_at": route_map["confirmed_at"],
        },
    }
    attempts = {"failed": failed_attempt}
    if reference_attempt is not None: attempts["reference"] = reference_attempt
    document = {
        "contract_version": CONTRACT_VERSION,
        "pipeline_version": PIPELINE_VERSION,
        "route": route,
        "attempts": attempts,
        "divergence_candidates": align_contact_sequences(failed_attempt, reference_attempt) if reference_attempt else [],
        "evidence_frames": failed_frames + reference_frames,
        "limitations": limitations,
    }
    validate_v02(document)
    return stamp_hash(document)
