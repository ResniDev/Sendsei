from __future__ import annotations

import unittest
from pathlib import Path
from types import SimpleNamespace

from sendsei_cv.models import Abstention, FrameSample, SampleBatch
from sendsei_cv.pose import MediaPipePoseAdapter


def sample_batch(count: int = 4) -> SampleBatch:
    frames = tuple(
        FrameSample(f"frame_{index}", index * 100, object()) for index in range(count)
    )
    return SampleBatch(tuple(frame.timestamp_ms for frame in frames), frames)


class FakeBackend:
    def __init__(self, visible: bool = True, fail: bool = False) -> None:
        self.visible = visible
        self.fail = fail
        self.closed = False

    def detect(self, _frame: FrameSample):
        if self.fail:
            raise RuntimeError("inference error")
        score = 0.9 if self.visible else 0.1
        return [
            SimpleNamespace(x=0.1, y=0.2, z=-0.01, visibility=score, presence=score)
            for _ in range(33)
        ]

    def close(self) -> None:
        self.closed = True


class PoseTests(unittest.TestCase):
    def test_missing_model_abstains_before_importing_runtime(self) -> None:
        result = MediaPipePoseAdapter(Path("missing.task")).analyze(sample_batch())
        self.assertEqual(result.status, "abstained")
        self.assertEqual(result.abstention.code, "model_unavailable")

    def test_upstream_abstention_is_preserved(self) -> None:
        batch = SampleBatch(
            (),
            abstention=Abstention("media_unavailable", "missing", retryable=False),
        )
        result = MediaPipePoseAdapter(Path("missing.task")).analyze(batch)
        self.assertEqual(result.abstention.code, "media_unavailable")

    def test_visible_pose_completes_and_keeps_normalized_landmarks(self) -> None:
        backend = FakeBackend()
        result = MediaPipePoseAdapter(
            Path("unused.task"), backend_factory=lambda: backend
        ).analyze(sample_batch())
        self.assertEqual(result.status, "completed")
        self.assertEqual(len(result.frames), 4)
        self.assertEqual(len(result.frames[0].landmarks), 33)
        self.assertEqual(result.frames[0].landmarks[0].index, 0)
        self.assertEqual(result.frames[0].landmarks[15].name, "left_wrist")
        self.assertEqual(result.frames[0].mean_visibility, 0.9)
        self.assertTrue(backend.closed)

    def test_missing_pose_runtime_abstains(self) -> None:
        def unavailable_backend():
            raise ImportError("mediapipe unavailable")

        result = MediaPipePoseAdapter(
            Path("unused.task"), backend_factory=unavailable_backend
        ).analyze(sample_batch())
        self.assertEqual(result.status, "abstained")
        self.assertEqual(result.abstention.code, "pose_runtime_unavailable")

    def test_low_visibility_abstains_instead_of_inventing_feedback(self) -> None:
        result = MediaPipePoseAdapter(
            Path("unused.task"), backend_factory=lambda: FakeBackend(visible=False)
        ).analyze(sample_batch())
        self.assertEqual(result.status, "abstained")
        self.assertEqual(result.abstention.code, "insufficient_visibility")
        self.assertTrue(all(not frame.usable_pose for frame in result.frames))

    def test_inference_failure_abstains_and_closes_backend(self) -> None:
        backend = FakeBackend(fail=True)
        result = MediaPipePoseAdapter(
            Path("unused.task"), backend_factory=lambda: backend
        ).analyze(sample_batch())
        self.assertEqual(result.abstention.code, "pose_inference_failed")
        self.assertTrue(backend.closed)


if __name__ == "__main__":
    unittest.main()
