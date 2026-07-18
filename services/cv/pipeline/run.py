"""Run the deterministic pipeline on one attempt.

    python -m pipeline.run --landmarks spike/sucessTrim_norm.landmarks.json \
        --holds data/holds.demo.json --video spike/sucessTrim_norm.mp4 --out out
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import evidence
from .contacts import detect_contacts
from .io import load_holds, load_tracks
from .phases import segment_phases
from .smoothing import smooth_all

BASE_LIMITATIONS = [
    "All measurements are 2D image-plane observations from a single fixed camera; "
    "depth, force, and definitive causality are not observable.",
    "Hold polygons are human-authored and pending confirmation.",
]


def main() -> None:
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--landmarks", type=Path, required=True)
    ap.add_argument("--holds", type=Path, required=True)
    ap.add_argument("--video", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path("out"))
    args = ap.parse_args()

    raw_tracks, meta = load_tracks(args.landmarks)
    tracks = smooth_all(raw_tracks)
    holds = load_holds(args.holds)

    events = detect_contacts(tracks, holds)
    clip_end_ms = int(raw_tracks["hip"].time_ms[-1])
    segs = segment_phases(events, tracks, holds, clip_end_ms)

    print(f"\n{meta['source_video']}: {len(events)} contact events, {len(segs)} phases")
    for e in events:
        print(f"  {e.limb:<11} {e.hold_id:<4} {e.status:<10} conf={e.confidence:.2f} "
              f"{e.start_ms}-{e.end_ms}ms" + (f"  [{'; '.join(e.reasons)}]" if e.reasons else ""))
    print()
    for s in segs:
        state = ", ".join(f"{c.limb.split('_')[0][0].upper()}{c.limb.split('_')[1][0].upper()}:{c.hold_id}"
                          for c in s.contacts if c.status == "confirmed")
        print(f"  {s.phase_id:<3} {s.start_ms:>6}-{s.end_ms:<6} {s.evidence_quality:<7} "
              f"{s.label}  [{state}]")
        for r in s.low_quality_reasons:
            print(f"        - {r}")

    attempt = evidence.build_attempt(segs, tracks, "R", clip_end_ms, video_url="")
    frames = evidence.build_evidence_frames(
        segs, tracks, holds, args.video, "reference", "R", args.out, fps=meta["fps"])
    doc = evidence.assemble(holds, attempt, frames, None, [], BASE_LIMITATIONS)
    path = evidence.write(doc, args.out)
    print(f"\nContract-valid evidence -> {path} ({len(frames)} evidence frames)")


if __name__ == "__main__":
    main()
