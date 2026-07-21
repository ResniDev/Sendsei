import json
from pathlib import Path

import pytest

from adapter import align_contact_sequences, assemble_v02, route_map_to_holds, select_review_frames, stamp_hash


def route_map():
    return {
        "coordinate_space": "normalized_display_upright",
        "target_color": {"display_hex": "#ff00aa", "value": [0.5, 0.2, -0.1], "tolerance": 0.1},
        "confirmed_at": "2026-07-21T12:00:00Z",
        "holds": [{"id": "H1", "polygon": [[0.1, 0.8], [0.2, 0.8], [0.2, 0.9]], "membership": "target_color", "role": "start"}],
    }


def attempt(phase="F-P01", hold="H1"):
    return {"video_url": "derived/job/failed_norm.mp4", "duration_ms": 1000, "phases": [{"phase_id": phase, "contacts": [{"limb": "left_hand", "hold_id": hold}]}]}


def test_route_map_is_job_specific_and_normalized():
    output = route_map_to_holds(route_map(), "abc")
    assert output["route_id"] == "job-abc"
    assert output["holds"][0]["confirmation_source"] == "user_confirmed"


def test_rejects_out_of_bounds_route_map():
    value = route_map(); value["holds"][0]["polygon"][0][0] = 2
    with pytest.raises(ValueError): route_map_to_holds(value, "abc")


def test_rejects_unconfirmed_route_color():
    value = route_map(); value["target_color"] = {"display_hex": "#ff00aa"}
    with pytest.raises(ValueError): route_map_to_holds(value, "abc")


def test_standalone_does_not_fabricate_reference_and_hash_is_repeatable():
    mobile = route_map(); holds = route_map_to_holds(mobile, "abc")
    first = assemble_v02(holds, attempt(), [], None, [], mobile, [])
    second = assemble_v02(holds, attempt(), [], None, [], mobile, [])
    assert list(first["attempts"]) == ["failed"]
    assert first["evidence_hash"] == second["evidence_hash"]


def test_comparison_alignment_emits_only_unmatched_states():
    divergences = align_contact_sequences(attempt("F-P01", "H2"), attempt("R-P01", "H1"))
    assert divergences[0]["phase_id"] == "F-P01"


def test_review_frames_include_both_attempts_when_comparing():
    frames = [
        {"frame_id": f"F-{index}", "attempt": "failed", "phase_id": "F-P01", "time_ms": index}
        for index in range(20)
    ] + [
        {"frame_id": f"R-{index}", "attempt": "reference", "phase_id": "R-P01", "time_ms": index}
        for index in range(3)
    ]
    document = {
        "attempts": {
            "failed": {"key_moments": [{"phase_id": "F-P01"}]},
            "reference": {"key_moments": [{"phase_id": "R-P01"}]},
        },
        "divergence_candidates": [{"phase_id": "F-P01"}],
        "evidence_frames": frames,
    }

    selected = select_review_frames(document, limit=12)

    assert len(selected) == 12
    assert {frame["attempt"] for frame in selected} == {"failed", "reference"}
    assert [frame["attempt"] for frame in selected[:6]] == [
        "failed", "reference", "failed", "reference", "failed", "reference",
    ]


def test_review_frame_selection_is_empty_for_non_positive_limit():
    assert select_review_frames({"attempts": {}, "evidence_frames": []}, limit=0) == []
