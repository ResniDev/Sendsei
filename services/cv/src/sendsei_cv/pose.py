"""MediaPipe Tasks pose adapter with explicit evidence abstention."""

from __future__ import annotations

import importlib
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from .models import Abstention, FrameSample, PoseBatch, PoseFrame, PoseLandmark, SampleBatch

PIPELINE_VERSION = "mediapipe-pose-v0.1.0"
POSE_LANDMARK_NAMES = (
    "nose",
    "left_eye_inner",
    "left_eye",
    "left_eye_outer",
    "right_eye_inner",
    "right_eye",
    "right_eye_outer",
    "left_ear",
    "right_ear",
    "mouth_left",
    "mouth_right",
    "left_shoulder",
    "right_shoulder",
    "left_elbow",
    "right_elbow",
    "left_wrist",
    "right_wrist",
    "left_pinky",
    "right_pinky",
    "left_index",
    "right_index",
    "left_thumb",
    "right_thumb",
    "left_hip",
    "right_hip",
    "left_knee",
    "right_knee",
    "left_ankle",
    "right_ankle",
    "left_heel",
    "right_heel",
    "left_foot_index",
    "right_foot_index",
)


class PoseBackend(Protocol):
    def detect(self, frame: FrameSample) -> Sequence[Any]: ...

    def close(self) -> None: ...


@dataclass(frozen=True)
class PosePolicy:
    minimum_visible_landmarks: int = 20
    minimum_landmark_visibility: float = 0.5
    minimum_mean_visibility: float = 0.5
    minimum_usable_frame_ratio: float = 0.25


DEFAULT_POSE_POLICY = PosePolicy()


class _MediaPipeBackend:
    def __init__(self, model_path: Path) -> None:
        mediapipe = importlib.import_module("mediapipe")
        tasks_python = importlib.import_module("mediapipe.tasks.python")
        vision = importlib.import_module("mediapipe.tasks.python.vision")
        cv2 = importlib.import_module("cv2")

        options = vision.PoseLandmarkerOptions(
            base_options=tasks_python.BaseOptions(model_asset_path=str(model_path)),
            running_mode=vision.RunningMode.VIDEO,
            num_poses=1,
            output_segmentation_masks=False,
        )
        self._mediapipe = mediapipe
        self._cv2 = cv2
        self._landmarker = vision.PoseLandmarker.create_from_options(options)

    def detect(self, frame: FrameSample) -> Sequence[Any]:
        rgb_image = self._cv2.cvtColor(frame.bgr_image, self._cv2.COLOR_BGR2RGB)
        image = self._mediapipe.Image(
            image_format=self._mediapipe.ImageFormat.SRGB,
            data=rgb_image,
        )
        result = self._landmarker.detect_for_video(image, frame.timestamp_ms)
        return result.pose_landmarks[0] if result.pose_landmarks else ()

    def close(self) -> None:
        self._landmarker.close()


def _landmark_value(landmark: Any, name: str) -> float:
    value = getattr(landmark, name, 0.0)
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


class MediaPipePoseAdapter:
    """Convert MediaPipe VIDEO-mode results into stable, dependency-free records."""

    def __init__(
        self,
        model_path: str | Path,
        policy: PosePolicy = DEFAULT_POSE_POLICY,
        *,
        backend_factory: Callable[[], PoseBackend] | None = None,
    ) -> None:
        self._model_path = Path(model_path)
        self._policy = policy
        self._backend_factory = backend_factory

    def _create_backend(self) -> PoseBackend:
        if self._backend_factory is not None:
            return self._backend_factory()
        return _MediaPipeBackend(self._model_path)

    def analyze(self, samples: SampleBatch) -> PoseBatch:
        if samples.abstention is not None or not samples.frames:
            source = samples.abstention or Abstention(
                "frames_unavailable", "No decoded frames were provided.", retryable=False
            )
            return PoseBatch(
                status="abstained",
                pipeline_version=PIPELINE_VERSION,
                limitations=samples.limitations,
                abstention=source,
            )
        if self._backend_factory is None and not self._model_path.is_file():
            return PoseBatch(
                status="abstained",
                pipeline_version=PIPELINE_VERSION,
                limitations=samples.limitations,
                abstention=Abstention(
                    "model_unavailable",
                    f"Pose Landmarker model is unavailable: {self._model_path}",
                    retryable=True,
                ),
            )

        try:
            backend = self._create_backend()
        except (ImportError, ModuleNotFoundError):
            return PoseBatch(
                status="abstained",
                pipeline_version=PIPELINE_VERSION,
                limitations=samples.limitations,
                abstention=Abstention(
                    "pose_runtime_unavailable",
                    "MediaPipe Tasks or OpenCV is not installed in the CV worker.",
                    retryable=True,
                ),
            )
        except (OSError, RuntimeError, ValueError) as error:
            return PoseBatch(
                status="abstained",
                pipeline_version=PIPELINE_VERSION,
                limitations=samples.limitations,
                abstention=Abstention(
                    "pose_initialization_failed",
                    f"Pose Landmarker could not initialize: {error}",
                    retryable=True,
                ),
            )

        pose_frames: list[PoseFrame] = []
        try:
            for frame in samples.frames:
                raw_landmarks = backend.detect(frame)
                landmarks = tuple(
                    PoseLandmark(
                        index=index,
                        name=(
                            POSE_LANDMARK_NAMES[index]
                            if index < len(POSE_LANDMARK_NAMES)
                            else f"landmark_{index}"
                        ),
                        x=_landmark_value(raw, "x"),
                        y=_landmark_value(raw, "y"),
                        z=_landmark_value(raw, "z"),
                        visibility=_landmark_value(raw, "visibility"),
                        presence=_landmark_value(raw, "presence"),
                    )
                    for index, raw in enumerate(raw_landmarks)
                )
                mean_visibility = (
                    sum(item.visibility for item in landmarks) / len(landmarks)
                    if landmarks
                    else 0.0
                )
                visible_count = sum(
                    item.visibility >= self._policy.minimum_landmark_visibility
                    and item.presence >= self._policy.minimum_landmark_visibility
                    for item in landmarks
                )
                usable = (
                    visible_count >= self._policy.minimum_visible_landmarks
                    and mean_visibility >= self._policy.minimum_mean_visibility
                )
                pose_frames.append(
                    PoseFrame(
                        frame_id=frame.frame_id,
                        timestamp_ms=frame.timestamp_ms,
                        landmarks=landmarks,
                        usable_pose=usable,
                        mean_visibility=round(mean_visibility, 6),
                    )
                )
        except (OSError, RuntimeError, TypeError, ValueError) as error:
            return PoseBatch(
                status="abstained",
                pipeline_version=PIPELINE_VERSION,
                frames=tuple(pose_frames),
                limitations=samples.limitations,
                abstention=Abstention(
                    "pose_inference_failed", f"Pose inference stopped: {error}", retryable=True
                ),
            )
        finally:
            backend.close()

        usable_count = sum(frame.usable_pose for frame in pose_frames)
        usable_ratio = usable_count / len(pose_frames)
        if usable_ratio < self._policy.minimum_usable_frame_ratio:
            return PoseBatch(
                status="abstained",
                pipeline_version=PIPELINE_VERSION,
                frames=tuple(pose_frames),
                limitations=samples.limitations
                + (f"Usable pose in {usable_count} of {len(pose_frames)} sampled frames.",),
                abstention=Abstention(
                    "insufficient_visibility",
                    "Pose visibility is too low to produce grounded feedback.",
                    retryable=False,
                ),
            )
        return PoseBatch(
            status="completed",
            pipeline_version=PIPELINE_VERSION,
            frames=tuple(pose_frames),
            limitations=samples.limitations,
        )
