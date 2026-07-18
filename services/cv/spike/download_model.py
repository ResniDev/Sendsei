"""Download the MediaPipe Pose Landmarker Heavy model (~30 MB) into spike/models/."""

import sys
import urllib.request
from pathlib import Path

MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
    "pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task"
)
MODEL_PATH = Path(__file__).parent / "models" / "pose_landmarker_heavy.task"


def main() -> None:
    if MODEL_PATH.exists() and MODEL_PATH.stat().st_size > 1_000_000:
        print(f"Model already present: {MODEL_PATH}")
        return
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading {MODEL_URL} ...")
    urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
    size_mb = MODEL_PATH.stat().st_size / 1e6
    print(f"Saved {MODEL_PATH} ({size_mb:.1f} MB)")


if __name__ == "__main__":
    sys.exit(main())
