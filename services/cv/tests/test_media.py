from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from sendsei_cv.media import MediaPolicy, inspect_video, validate_metadata
from sendsei_cv.models import MediaMetadata


class FakeCapture:
    def __init__(self, opened: bool, properties: dict[int, float]) -> None:
        self.opened = opened
        self.properties = properties
        self.released = False

    def isOpened(self) -> bool:
        return self.opened

    def get(self, key: int) -> float:
        return self.properties.get(key, 0.0)

    def release(self) -> None:
        self.released = True


class FakeCv2:
    CAP_PROP_FPS = 1
    CAP_PROP_FRAME_COUNT = 2
    CAP_PROP_FRAME_WIDTH = 3
    CAP_PROP_FRAME_HEIGHT = 4

    def __init__(self, capture: FakeCapture) -> None:
        self.capture = capture

    def VideoCapture(self, _path: str) -> FakeCapture:
        return self.capture


class BrokenCv2(FakeCv2):
    def VideoCapture(self, _path: str) -> FakeCapture:
        raise RuntimeError("decoder failed")


class MediaTests(unittest.TestCase):
    def test_validation_has_stable_codes(self) -> None:
        metadata = MediaMetadata(
            path=Path("bad.mp4"),
            size_bytes=101 * 1024 * 1024,
            duration_ms=91_000,
            width_px=100,
            height_px=100,
            frame_rate=2.0,
            frame_count=0,
        )
        issues = validate_metadata(metadata, MediaPolicy())
        self.assertEqual(
            [issue.code for issue in issues],
            [
                "media_too_large",
                "media_too_long",
                "resolution_too_low",
                "invalid_frame_rate",
                "no_video_frames",
            ],
        )

    def test_missing_video_abstains_without_loading_decoder(self) -> None:
        result = inspect_video(Path("does-not-exist.mp4"))
        self.assertEqual(result.abstention.code, "media_unavailable")
        self.assertFalse(result.valid)

    def test_probe_derives_duration_from_frames_and_fps(self) -> None:
        capture = FakeCapture(True, {1: 30.0, 2: 300.0, 3: 1280.0, 4: 720.0})
        cv2 = FakeCv2(capture)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "clip.mp4"
            path.write_bytes(b"video-bytes")
            result = inspect_video(path, cv2_module=cv2)

        self.assertTrue(result.valid)
        self.assertEqual(result.metadata.duration_ms, 10_000)
        self.assertEqual(result.metadata.width_px, 1280)
        self.assertTrue(capture.released)

    def test_decoder_initialization_failure_abstains(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "clip.mp4"
            path.write_bytes(b"video-bytes")
            result = inspect_video(path, cv2_module=BrokenCv2(FakeCapture(False, {})))
        self.assertEqual(result.abstention.code, "decoder_initialization_failed")


if __name__ == "__main__":
    unittest.main()
