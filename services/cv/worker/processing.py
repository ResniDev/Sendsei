"""Run the deterministic pipeline for one uploaded attempt clip."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

CV_ROOT = Path(__file__).parents[1]
SPIKE = CV_ROOT / "spike"

sys.path.insert(0, str(CV_ROOT))  # contracts.py + pipeline package

from pipeline import evidence  # noqa: E402
from pipeline.contacts import detect_contacts  # noqa: E402
from pipeline.io import load_holds, load_tracks  # noqa: E402
from pipeline.phases import segment_phases  # noqa: E402
from pipeline.smoothing import smooth_all  # noqa: E402
from pipeline.topout import detect_analysis_end, truncate_events  # noqa: E402


def _run(script: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, str(SPIKE / script), *args],
        check=True, cwd=str(SPIKE), capture_output=True, text=True,
    )


def normalize(src: Path, dst: Path, *, start_ms: int = 0, end_ms: int | None = None) -> None:
    args = [str(src), str(dst), "--start-ms", str(start_ms)]
    if end_ms is not None:
        args.extend(["--end-ms", str(end_ms)])
    _run("normalize.py", *args)


def extract_landmarks(video: Path, out_json: Path) -> None:
    _run("extract_pose.py", str(video), "--all", "-o", str(out_json))


def analyze_attempt(video: Path, landmarks_json: Path, holds_path: Path,
                    attempt: str, letter: str, out_dir: Path,
                    video_url: str) -> tuple[dict, list[dict], dict, list[str]]:
    """Return (attempt_payload, evidence_frames, holds, limitation_notes)."""
    raw_tracks, meta = load_tracks(landmarks_json)
    tracks = smooth_all(raw_tracks)
    holds = load_holds(holds_path)
    events = detect_contacts(tracks, holds)
    clip_end_ms = int(raw_tracks["hip"].time_ms[-1])
    analysis_end_ms, notes = detect_analysis_end(events, holds, clip_end_ms)
    events = truncate_events(events, analysis_end_ms)
    segs = segment_phases(events, tracks, holds, analysis_end_ms)
    payload = evidence.build_attempt(segs, tracks, letter, clip_end_ms, video_url,
                                     analysis_end_ms=analysis_end_ms)
    flags_by_phase = {p["phase_id"]: p["flags"] for p in payload["phases"]}
    frames = evidence.build_evidence_frames(
        segs, tracks, holds, video, attempt, letter, out_dir, fps=meta["fps"],
        flags_by_phase=flags_by_phase)
    return payload, frames, holds, notes
