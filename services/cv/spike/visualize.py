"""Render a skeleton contact sheet from landmarks.json for the Phase 0 visual check.

Hands (wrist + hand landmarks) draw in green, feet (ankle/heel/toe) in cyan,
the rest of the body in white — the Phase 0 gate is specifically "do hands
and feet track well enough on the hero clips".

Usage:
    python visualize.py video_norm.mp4 video_norm.landmarks.json [-n 12] [-o sheet.png]
"""

import argparse
import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np

# BlazePose 33-landmark topology (hardcoded — independent of mp.solutions legacy module).
POSE_CONNECTIONS = [
    (0, 1), (1, 2), (2, 3), (3, 7), (0, 4), (4, 5), (5, 6), (6, 8), (9, 10),
    (11, 12), (11, 13), (13, 15), (15, 17), (15, 19), (15, 21), (17, 19),
    (12, 14), (14, 16), (16, 18), (16, 20), (16, 22), (18, 20),
    (11, 23), (12, 24), (23, 24), (23, 25), (24, 26), (25, 27), (26, 28),
    (27, 29), (28, 30), (29, 31), (30, 32), (27, 31), (28, 32),
]
HAND_IDS = {15, 16, 17, 18, 19, 20, 21, 22}
FOOT_IDS = {27, 28, 29, 30, 31, 32}

WHITE, GREEN, CYAN, RED = (255, 255, 255), (0, 220, 0), (255, 220, 0), (0, 0, 255)


def color_for(i: int, j: int):
    if i in HAND_IDS or j in HAND_IDS:
        return GREEN
    if i in FOOT_IDS or j in FOOT_IDS:
        return CYAN
    return WHITE


def draw_pose(img: np.ndarray, landmarks: list[dict]) -> np.ndarray:
    h, w = img.shape[:2]
    pts = {lm["i"]: (int(lm["x"] * w), int(lm["y"] * h), lm["visibility"]) for lm in landmarks}
    for i, j in POSE_CONNECTIONS:
        if i in pts and j in pts:
            cv2.line(img, pts[i][:2], pts[j][:2], color_for(i, j), 2)
    for i, (x, y, vis) in pts.items():
        c = GREEN if i in HAND_IDS else CYAN if i in FOOT_IDS else WHITE
        # Low-visibility landmarks flag in red so occlusion is obvious on the sheet.
        cv2.circle(img, (x, y), 4, c if vis >= 0.5 else RED, -1)
    return img


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("video", type=Path)
    ap.add_argument("landmarks", type=Path)
    ap.add_argument("-n", "--num-frames", type=int, default=12)
    ap.add_argument("-o", "--output", type=Path)
    args = ap.parse_args()

    data = json.loads(args.landmarks.read_text())
    frames_with_pose = [f for f in data["frames"] if f["landmarks"]]
    if not frames_with_pose:
        sys.exit("No frames with a detected pose - nothing to visualize.")
    step = max(1, len(frames_with_pose) // args.num_frames)
    picked = frames_with_pose[::step][: args.num_frames]

    cap = cv2.VideoCapture(str(args.video))
    tiles = []
    for f in picked:
        cap.set(cv2.CAP_PROP_POS_FRAMES, f["frame_index"])
        ok, img = cap.read()
        if not ok:
            continue
        img = draw_pose(img, f["landmarks"])
        label = f"#{f['frame_index']} t={f['timestamp_ms']}ms usable={f['usable_pose']}"
        cv2.putText(img, label, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 4)
        cv2.putText(img, label, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, WHITE, 1)
        tiles.append(cv2.resize(img, (img.shape[1] // 2, img.shape[0] // 2)))
    cap.release()

    cols = math.ceil(math.sqrt(len(tiles)))
    rows = math.ceil(len(tiles) / cols)
    th, tw = tiles[0].shape[:2]
    sheet = np.zeros((rows * th, cols * tw, 3), dtype=np.uint8)
    for k, tile in enumerate(tiles):
        r, c = divmod(k, cols)
        sheet[r * th:(r + 1) * th, c * tw:(c + 1) * tw] = tile

    out = args.output or args.video.with_suffix(".sheet.png")
    cv2.imwrite(str(out), sheet)
    print(f"Contact sheet ({len(tiles)} frames) -> {out}")
    print("Check: green = hands, cyan = feet, red dots = low visibility (<0.5).")


if __name__ == "__main__":
    main()
