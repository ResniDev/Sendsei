"""Extract MediaPipe Pose Landmarker Heavy landmarks from a normalized clip.

Phase 0 spike: raw landmarks only, no smoothing (smoothing is Phase 1 and
must be inspectable against these raw values). VIDEO mode, one pose,
segmentation off, per the tech-stack decision.

Output JSON per frame: timestamp_ms, 33 normalized landmarks with
visibility/presence, and a usable_pose flag.

Usage:
    python extract_pose.py video_norm.mp4 [-o landmarks.json] [--all | --max-frames N]
"""

import argparse
import json
import sys
from pathlib import Path

import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

MODEL_PATH = Path(__file__).parent / "models" / "pose_landmarker_heavy.task"

# Heuristic only, for the spike's visual triage: a pose is "usable" when it was
# detected and the limbs we care about (wrists, ankles, hips) are mostly visible.
KEY_LANDMARKS = [15, 16, 23, 24, 27, 28]
USABLE_MIN_VISIBILITY = 0.5


def build_landmarker() -> vision.PoseLandmarker:
    if not MODEL_PATH.exists():
        sys.exit(f"Model missing: {MODEL_PATH}\nRun: python download_model.py")
    options = vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(MODEL_PATH)),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
        output_segmentation_masks=False,
    )
    return vision.PoseLandmarker.create_from_options(options)


def extract(video: Path, max_frames: int | None) -> dict:
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        sys.exit(f"Cannot open video: {video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    landmarker = build_landmarker()
    frames = []
    idx = 0
    while True:
        if max_frames is not None and idx >= max_frames:
            break
        ok, frame_bgr = cap.read()
        if not ok:
            break
        # Normalized video is CFR, so the timestamp derives from the index.
        timestamp_ms = round(idx * 1000.0 / fps)
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        result = landmarker.detect_for_video(mp_image, timestamp_ms)

        if result.pose_landmarks:
            lms = result.pose_landmarks[0]
            landmarks = [
                {
                    "i": i,
                    "x": round(lm.x, 5),
                    "y": round(lm.y, 5),
                    "z": round(lm.z, 5),
                    "visibility": round(lm.visibility, 4),
                    "presence": round(lm.presence, 4),
                }
                for i, lm in enumerate(lms)
            ]
            key_vis = [landmarks[i]["visibility"] for i in KEY_LANDMARKS]
            usable = min(key_vis) >= USABLE_MIN_VISIBILITY
        else:
            landmarks = []
            usable = False

        frames.append(
            {
                "frame_index": idx,
                "timestamp_ms": timestamp_ms,
                "usable_pose": usable,
                "landmarks": landmarks,
            }
        )
        idx += 1
    cap.release()
    landmarker.close()

    detected = sum(1 for f in frames if f["landmarks"])
    usable = sum(1 for f in frames if f["usable_pose"])
    print(f"{video.name}: {idx} frames, pose detected in {detected}, usable in {usable}")

    return {
        "source_video": video.name,
        "model": "pose_landmarker_heavy",
        "running_mode": "VIDEO",
        "smoothing": "none (raw spike output)",
        "fps": fps,
        "width": width,
        "height": height,
        "frames": frames,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("video", type=Path)
    ap.add_argument("-o", "--output", type=Path)
    ap.add_argument("--max-frames", type=int, default=100, help="Phase 0 default: first 100 frames")
    ap.add_argument("--all", action="store_true", help="process the whole clip")
    args = ap.parse_args()

    if not args.video.exists():
        sys.exit(f"Video not found: {args.video}")
    out = args.output or args.video.with_suffix(".landmarks.json")
    data = extract(args.video, None if getattr(args, "all") else args.max_frames)
    out.write_text(json.dumps(data, indent=1))
    print(f"Wrote {out}")


if __name__ == "__main__":
    main()
