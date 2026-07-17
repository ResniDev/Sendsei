"""Reproducible frame selection and bounded OpenCV decoding."""

from __future__ import annotations

import importlib
from pathlib import Path
from types import ModuleType

from .models import Abstention, FrameSample, SampleBatch


def select_sample_timestamps(duration_ms: int, sample_count: int = 75) -> tuple[int, ...]:
    """Return midpoint timestamps for equal temporal bins using integer arithmetic."""

    if duration_ms <= 0:
        raise ValueError("duration_ms must be positive")
    if not 1 <= sample_count <= 100:
        raise ValueError("sample_count must be between 1 and 100")

    count = min(sample_count, duration_ms)
    return tuple(((2 * index + 1) * duration_ms) // (2 * count) for index in range(count))


def _load_cv2() -> ModuleType:
    return importlib.import_module("cv2")


def sample_video(
    path: str | Path,
    *,
    duration_ms: int,
    sample_count: int = 75,
    max_width_px: int = 720,
    cv2_module: ModuleType | None = None,
) -> SampleBatch:
    """Decode selected BGR frames without buffering the complete video in memory."""

    timestamps = select_sample_timestamps(duration_ms, sample_count)
    media_path = Path(path)
    if not media_path.is_file():
        return SampleBatch(
            requested_timestamps_ms=timestamps,
            abstention=Abstention(
                "media_unavailable", f"Video is unavailable: {media_path}", retryable=False
            ),
        )
    try:
        cv2 = cv2_module or _load_cv2()
    except (ImportError, ModuleNotFoundError):
        return SampleBatch(
            requested_timestamps_ms=timestamps,
            abstention=Abstention(
                "decoder_unavailable", "OpenCV is not installed in the CV worker.", retryable=True
            ),
        )

    try:
        capture = cv2.VideoCapture(str(media_path))
    except (OSError, RuntimeError, TypeError, ValueError) as error:
        return SampleBatch(
            requested_timestamps_ms=timestamps,
            abstention=Abstention(
                "decoder_initialization_failed",
                f"OpenCV could not initialize video decoding: {error}",
                retryable=True,
            ),
        )
    frames: list[FrameSample] = []
    failed_timestamps: list[int] = []
    try:
        if not capture.isOpened():
            return SampleBatch(
                requested_timestamps_ms=timestamps,
                abstention=Abstention(
                    "media_unreadable", "OpenCV could not open the uploaded video.", retryable=False
                ),
            )

        for timestamp_ms in timestamps:
            capture.set(cv2.CAP_PROP_POS_MSEC, float(timestamp_ms))
            success, frame = capture.read()
            if not success or frame is None:
                failed_timestamps.append(timestamp_ms)
                continue
            height, width = frame.shape[:2]
            if width > max_width_px:
                scale = max_width_px / width
                frame = cv2.resize(
                    frame,
                    (max_width_px, max(1, int(round(height * scale)))),
                    interpolation=cv2.INTER_AREA,
                )
            frames.append(
                FrameSample(
                    frame_id=f"frame_{timestamp_ms:08d}",
                    timestamp_ms=timestamp_ms,
                    bgr_image=frame,
                )
            )
    finally:
        capture.release()

    if not frames:
        return SampleBatch(
            requested_timestamps_ms=timestamps,
            abstention=Abstention(
                "frames_unavailable", "No requested video frames could be decoded.", retryable=False
            ),
        )
    limitations = ()
    if failed_timestamps:
        limitations = (f"Could not decode {len(failed_timestamps)} of {len(timestamps)} samples.",)
    return SampleBatch(
        requested_timestamps_ms=timestamps,
        frames=tuple(frames),
        limitations=limitations,
    )
