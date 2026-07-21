"""Run the deterministic pipeline on one attempt.

With a manual hold map:

    python -m pipeline.run --landmarks spike/sucessTrim_norm.landmarks.json \
        --holds data/holds.demo.json --video spike/sucessTrim_norm.mp4 --out out

Without one, holds are derived from limb dwell clusters. Pass --landmarks-b to
fold a second clip of the same wall into the derivation:

    python -m pipeline.run --landmarks work/reference.landmarks.json \
        --landmarks-b work/failed.landmarks.json \
        --video work/reference_norm.mp4 --out out --self-check
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import evidence, holds_auto
from .contacts import detect_contacts
from .io import load_holds, load_tracks
from .phases import segment_phases
from .smoothing import smooth_all
from .topout import detect_analysis_end, truncate_events

BASE_LIMITATION = (
    "All measurements are 2D image-plane observations from a single fixed camera; "
    "depth, force, and definitive causality are not observable."
)
MANUAL_HOLDS_LIMITATION = "Hold polygons are human-authored and pending confirmation."


def analyze(landmarks: Path, holds_path: Path | None, video: Path, out_dir: Path,
            verbose: bool = True, landmarks_b: Path | None = None) -> Path:
    raw_tracks, meta = load_tracks(landmarks)
    tracks = smooth_all(raw_tracks)

    if holds_path is not None:
        holds = load_holds(holds_path)
        holds_limitation = MANUAL_HOLDS_LIMITATION
    else:
        # Derive from this clip, plus a second clip of the same wall if given.
        clips = {"a": tracks}
        if landmarks_b is not None:
            clips["b"] = smooth_all(load_tracks(landmarks_b)[0])
        holds = holds_auto.derive_holds(clips, route_id=f"auto-{video.stem}",
                                        route_name=f"Derived wall map ({video.stem})")
        holds_limitation = holds["limitation"]
        holds_auto.write_holds(holds, out_dir / "holds.derived.json")
        if verbose:
            print(f"derived {len(holds['holds'])} holds from dwell clusters "
                  f"({holds['derivation']['dwell_spans']} spans)")

    events = detect_contacts(tracks, holds)
    clip_end_ms = int(raw_tracks["hip"].time_ms[-1])
    analysis_end_ms, topout_notes = detect_analysis_end(events, holds, clip_end_ms)
    events = truncate_events(events, analysis_end_ms)
    segs = segment_phases(events, tracks, holds, analysis_end_ms)

    if verbose:
        print(f"\n{meta['source_video']}: {len(events)} contact events, {len(segs)} phases")
        for e in events:
            print(f"  {e.limb:<11} {e.hold_id:<4} {e.status:<10} conf={e.confidence:.2f} "
                  f"{e.start_ms}-{e.end_ms}ms"
                  + (f"  [{'; '.join(e.reasons)}]" if e.reasons else ""))
        print()

    attempt = evidence.build_attempt(segs, tracks, "R", clip_end_ms, video_url="",
                                     analysis_end_ms=analysis_end_ms)
    flags_by_phase = {p["phase_id"]: p["flags"] for p in attempt["phases"]}

    if verbose:
        for p in attempt["phases"]:
            state = ", ".join(f"{c['limb'].split('_')[0][0].upper()}"
                              f"{c['limb'].split('_')[1][0].upper()}:{c['hold_id']}"
                              for c in p["contacts"] if c["status"] == "confirmed")
            flags = " ".join(f"<{f['kind']}>" for f in p["flags"])
            print(f"  {p['phase_id']:<3} {p['start_ms']:>6}-{p['end_ms']:<6} "
                  f"{p['evidence_quality']:<7} {p['label']}  [{state}] {flags}")
            for r in p["low_quality_reasons"]:
                print(f"        - {r}")
        for km in attempt["key_moments"]:
            print(f"  * key moment #{km['rank']}: {km['kind']} in {km['phase_id']} "
                  f"at {km['time_ms']} ms")
        for note in topout_notes:
            print(f"  ! {note}")

    frames = evidence.build_evidence_frames(
        segs, tracks, holds, video, "reference", "R", out_dir, fps=meta["fps"],
        flags_by_phase=flags_by_phase)
    doc = evidence.assemble(holds, attempt, frames, None, [],
                            [BASE_LIMITATION, holds_limitation] + topout_notes)
    path = evidence.write(doc, out_dir)
    if verbose:
        print(f"\nContract-valid evidence -> {path} ({len(frames)} evidence frames)")
    return path


def main() -> None:
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--landmarks", type=Path, required=True)
    ap.add_argument("--landmarks-b", type=Path, default=None,
                    help="second clip of the same wall, folded into hold derivation")
    ap.add_argument("--holds", type=Path, default=None,
                    help="manual hold map; omit to derive holds from dwell clusters")
    ap.add_argument("--video", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path("out"))
    ap.add_argument("--self-check", action="store_true",
                    help="run the pipeline twice and fail unless the outputs are byte-identical")
    args = ap.parse_args()

    path = analyze(args.landmarks, args.holds, args.video, args.out,
                   landmarks_b=args.landmarks_b)

    if args.self_check:
        # Re-derives holds from scratch on pass 2, so this proves derivation is
        # deterministic too, not just everything downstream of it.
        second = analyze(args.landmarks, args.holds, args.video,
                         args.out / "self_check", verbose=False,
                         landmarks_b=args.landmarks_b)
        if path.read_bytes() == second.read_bytes():
            print("self-check OK: two runs produced byte-identical cv_evidence.json")
        else:
            print("self-check FAILED: outputs differ between runs")
            sys.exit(1)


if __name__ == "__main__":
    main()
