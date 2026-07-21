from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from sendsei_cv.sampling import sample_video, select_sample_timestamps


class FakeImage:
    shape = (1080, 1920, 3)


class FakeCapture:
    def __init__(self, outcomes: list[bool]) -> None:
        self.outcomes = iter(outcomes)
        self.positions: list[float] = []
        self.released = False

    def isOpened(self) -> bool:
        return True

    def set(self, _key: int, value: float) -> None:
        self.positions.append(value)

    def read(self):
        success = next(self.outcomes)
        return success, FakeImage() if success else None

    def release(self) -> None:
        self.released = True


class FakeCv2:
    CAP_PROP_POS_MSEC = 1
    INTER_AREA = 2

    def __init__(self, capture: FakeCapture) -> None:
        self.capture = capture
        self.resize_calls: list[tuple[int, int]] = []

    def VideoCapture(self, _path: str) -> FakeCapture:
        return self.capture

    def resize(self, _frame, size: tuple[int, int], interpolation: int):
        self.resize_calls.append(size)
        return FakeImage()


class BrokenCv2(FakeCv2):
    def VideoCapture(self, _path: str) -> FakeCapture:
        raise RuntimeError("decoder failed")


class SamplingTests(unittest.TestCase):
    def test_timestamps_are_stable_midpoints(self) -> None:
        self.assertEqual(select_sample_timestamps(1_000, 4), (125, 375, 625, 875))
        self.assertEqual(select_sample_timestamps(3, 75), (0, 1, 2))

    def test_invalid_requests_are_rejected(self) -> None:
        with self.assertRaises(ValueError):
            select_sample_timestamps(0)
        with self.assertRaises(ValueError):
            select_sample_timestamps(1_000, 101)

    def test_decoder_keeps_partial_samples_and_reports_limit(self) -> None:
        capture = FakeCapture([True, False, True])
        cv2 = FakeCv2(capture)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "clip.mp4"
            path.write_bytes(b"video")
            result = sample_video(
                path, duration_ms=3_000, sample_count=3, cv2_module=cv2
            )

        self.assertTrue(result.usable)
        self.assertEqual([frame.timestamp_ms for frame in result.frames], [500, 2_500])
        self.assertEqual(result.limitations, ("Could not decode 1 of 3 samples.",))
        self.assertEqual(cv2.resize_calls, [(720, 405), (720, 405)])
        self.assertTrue(capture.released)

    def test_no_decoded_frames_abstains(self) -> None:
        capture = FakeCapture([False])
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "clip.mp4"
            path.write_bytes(b"video")
            result = sample_video(
                path, duration_ms=1_000, sample_count=1, cv2_module=FakeCv2(capture)
            )
        self.assertEqual(result.abstention.code, "frames_unavailable")

    def test_decoder_initialization_failure_abstains(self) -> None:
        capture = FakeCapture([False])
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "clip.mp4"
            path.write_bytes(b"video")
            result = sample_video(
                path, duration_ms=1_000, sample_count=1, cv2_module=BrokenCv2(capture)
            )
        self.assertEqual(result.abstention.code, "decoder_initialization_failed")


if __name__ == "__main__":
    unittest.main()
