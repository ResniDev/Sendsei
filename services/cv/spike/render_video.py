"""Render the full clip with the MediaPipe skeleton (and optional holds) burned in.

This is a QA/demo export, not the product overlay - the web player draws SVG
from coordinates. Requires ffmpeg on PATH for the final H.264 encode.

Usage:
    python render_video.py video_norm.mp4 video_norm.landmarks.json \
        [--holds ../data/holds.demo.json] [-o overlay.mp4]
"""

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np

from visualize import draw_pose

HOLD_COLOR = (60, 200, 255)


def draw_holds(img: np.ndarray, holds: list[dict]) -> None:
    h, w = img.shape[:2]
    for hold in holds:
        pts = (np.asarray(hold["polygon"], dtype=np.float32) * [w, h]).astype(int)
        cv2.polylines(img, [pts], True, HOLD_COLOR, 2)
        cv2.putText(img, hold["id"], tuple(pts[0]), cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                    HOLD_COLOR, 2)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("video", type=Path)
    ap.add_argument("landmarks", type=Path)
    ap.add_argument("--holds", type=Path)
    ap.add_argument("-o", "--output", type=Path)
    args = ap.parse_args()

    data = json.loads(args.landmarks.read_text())
    by_index = {f["frame_index"]: f for f in data["frames"]}
    holds = json.loads(args.holds.read_text())["holds"] if args.holds else []
    out = args.output or args.video.with_name(f"{args.video.stem.replace('_norm', '')}_overlay.mp4")

    cap = cv2.VideoCapture(str(args.video))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "raw.mp4"
        writer = cv2.VideoWriter(str(raw), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
        idx = 0
        while True:
            ok, img = cap.read()
            if not ok:
                break
            if holds:
                draw_holds(img, holds)
            frame = by_index.get(idx)
            if frame and frame["landmarks"]:
                draw_pose(img, frame["landmarks"])
            writer.write(img)
            idx += 1
        writer.release()
        cap.release()
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(raw), "-c:v", "libx264",
             "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
             "-movflags", "+faststart", str(out)],
            check=True,
        )
    print(f"Overlay video ({idx} frames) -> {out}")


if __name__ == "__main__":
    main()
