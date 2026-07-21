"""Run Gabo's current v0.2 CV pipeline directly on local video files.

This is the no-R2 development path. It uses the same normalization, MediaPipe,
contact, phase, metric, evidence-frame, and v0.2 adapter code as the Modal
worker, but reads and writes the local filesystem.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from pathlib import Path

import adapter
from worker import processing


def _ensure_ffmpeg() -> None:
    if shutil.which("ffmpeg") and shutil.which("ffprobe"):
        return
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        package_root = Path(local_app_data) / "Microsoft" / "WinGet" / "Packages"
        candidates = sorted(
            package_root.glob("Gyan.FFmpeg_*/ffmpeg-*/bin/ffmpeg.exe"),
            reverse=True,
        )
        if candidates:
            os.environ["PATH"] = f"{candidates[0].parent}{os.pathsep}{os.environ.get('PATH', '')}"
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise SystemExit(
            "FFmpeg is not on PATH. Install it with `winget install Gyan.FFmpeg`, "
            "then reopen the terminal."
        )


def _analyze(
    source: Path,
    kind: str,
    letter: str,
    holds_path: Path,
    out_dir: Path,
    start_ms: int,
    end_ms: int | None,
) -> tuple[dict, list[dict], dict, list[str]]:
    normalized = out_dir / f"{kind}_norm.mp4"
    landmarks = out_dir / f"{kind}.landmarks.json"
    print(f"[{kind}] Normalizing {source}", flush=True)
    processing.normalize(source, normalized, start_ms=start_ms, end_ms=end_ms)
    print(f"[{kind}] Extracting MediaPipe pose", flush=True)
    processing.extract_landmarks(normalized, landmarks)
    print(f"[{kind}] Building contacts, phases, metrics, and evidence frames", flush=True)
    return processing.analyze_attempt(
        normalized,
        landmarks,
        holds_path,
        kind,
        letter,
        out_dir / "evidence",
        normalized.resolve().as_uri(),
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path, help="Standalone attempt video")
    parser.add_argument(
        "--route-map",
        type=Path,
        required=True,
        help="Confirmed v0.2 route-map JSON",
    )
    parser.add_argument("--reference", type=Path, help="Optional successful reference video")
    parser.add_argument("--out", type=Path, default=Path("out/local"))
    parser.add_argument("--start-ms", type=int, default=0)
    parser.add_argument("--end-ms", type=int)
    parser.add_argument(
        "--route-note",
        default="The local route map was manually prepared and should be checked by the climber.",
    )
    args = parser.parse_args()

    if not args.video.is_file():
        parser.error(f"video not found: {args.video}")
    if args.reference and not args.reference.is_file():
        parser.error(f"reference video not found: {args.reference}")
    if not args.route_map.is_file():
        parser.error(f"route map not found: {args.route_map}")
    if args.start_ms < 0 or (args.end_ms is not None and args.end_ms <= args.start_ms):
        parser.error("analysis window must have a non-negative start before its end")

    _ensure_ffmpeg()
    args.video = args.video.resolve()
    args.route_map = args.route_map.resolve()
    args.out = args.out.resolve()
    if args.reference:
        args.reference = args.reference.resolve()
    route_map = json.loads(args.route_map.read_text(encoding="utf-8"))
    args.out.mkdir(parents=True, exist_ok=True)
    holds_path = args.out / "holds.json"
    holds = adapter.write_holds(route_map, "local", holds_path)

    failed_attempt, failed_frames, _, failed_notes = _analyze(
        args.video, "failed", "F", holds_path, args.out, args.start_ms, args.end_ms
    )
    reference_attempt = None
    reference_frames: list[dict] = []
    reference_notes: list[str] = []
    if args.reference:
        reference_attempt, reference_frames, _, reference_notes = _analyze(
            args.reference, "reference", "R", holds_path, args.out, args.start_ms, args.end_ms
        )

    limitations = [
        "All measurements are 2D image-plane observations from one fixed camera; "
        "depth, force, and definitive causality are not observable.",
        "Standalone local analysis labels the required primary contract attempt as "
        "failed; the recording outcome was not independently verified.",
        args.route_note,
        *[f"failed attempt: {note}" for note in failed_notes],
        *[f"reference attempt: {note}" for note in reference_notes],
    ]
    evidence = adapter.assemble_v02(
        holds,
        failed_attempt,
        failed_frames,
        reference_attempt,
        reference_frames,
        route_map,
        limitations,
    )
    for frame in evidence["evidence_frames"]:
        frame_path = args.out / "evidence" / "frames" / f"{frame['frame_id']}.png"
        frame["image_url"] = frame_path.resolve().as_uri()
    adapter.stamp_hash(evidence)

    evidence_path = args.out / "cv_evidence.json"
    evidence_path.write_text(json.dumps(evidence, sort_keys=True, indent=2), encoding="utf-8")
    print(f"Evidence: {evidence_path.resolve()}")
    print(f"Pipeline: {evidence['pipeline_version']}; hash: {evidence['evidence_hash']}")
    print(
        f"Phases: {len(evidence['attempts']['failed']['phases'])}; "
        f"evidence frames: {len(evidence['evidence_frames'])}"
    )


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
