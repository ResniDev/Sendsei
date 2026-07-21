"""Authoritative media probing and deterministic policy checks."""

from __future__ import annotations

import importlib
import math
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType

from .models import Abstention, MediaIssue, MediaMetadata, MediaProbeResult


@dataclass(frozen=True)
class MediaPolicy:
    max_size_bytes: int = 100 * 1024 * 1024
    max_duration_ms: int = 90_000
    min_width_px: int = 320
    min_height_px: int = 240
    min_frame_rate: float = 5.0
    max_frame_rate: float = 120.0


DEFAULT_MEDIA_POLICY = MediaPolicy()


def validate_metadata(
    metadata: MediaMetadata, policy: MediaPolicy = DEFAULT_MEDIA_POLICY
) -> tuple[MediaIssue, ...]:
    """Validate in a stable order so worker errors are reproducible."""

    issues: list[MediaIssue] = []
    if metadata.size_bytes <= 0:
        issues.append(MediaIssue("empty_media", "The video file is empty."))
    elif metadata.size_bytes > policy.max_size_bytes:
        issues.append(MediaIssue("media_too_large", "The video exceeds the 100 MiB limit."))

    if metadata.duration_ms <= 0:
        issues.append(MediaIssue("invalid_duration", "The decoder reported no usable duration."))
    elif metadata.duration_ms > policy.max_duration_ms:
        issues.append(MediaIssue("media_too_long", "The selected analysis window exceeds the 90 second limit."))

    if metadata.width_px < policy.min_width_px or metadata.height_px < policy.min_height_px:
        issues.append(MediaIssue("resolution_too_low", "The decoded video resolution is too low."))
    if not math.isfinite(metadata.frame_rate) or not (
        policy.min_frame_rate <= metadata.frame_rate <= policy.max_frame_rate
    ):
        issues.append(MediaIssue("invalid_frame_rate", "The decoded frame rate is not supported."))
    if metadata.frame_count <= 0:
        issues.append(MediaIssue("no_video_frames", "The decoder found no video frames."))
    return tuple(issues)


def _load_cv2() -> ModuleType:
    return importlib.import_module("cv2")


def inspect_video(
    path: str | Path,
    policy: MediaPolicy = DEFAULT_MEDIA_POLICY,
    *,
    cv2_module: ModuleType | None = None,
) -> MediaProbeResult:
    """Probe a local upload with OpenCV and return errors as data, never guesses."""

    media_path = Path(path)
    if not media_path.is_file():
        return MediaProbeResult(
            abstention=Abstention(
                "media_unavailable", f"Video is unavailable: {media_path}", retryable=False
            )
        )

    try:
        cv2 = cv2_module or _load_cv2()
    except (ImportError, ModuleNotFoundError):
        return MediaProbeResult(
            abstention=Abstention(
                "decoder_unavailable", "OpenCV is not installed in the CV worker.", retryable=True
            )
        )

    try:
        capture = cv2.VideoCapture(str(media_path))
    except (OSError, RuntimeError, TypeError, ValueError) as error:
        return MediaProbeResult(
            abstention=Abstention(
                "decoder_initialization_failed",
                f"OpenCV could not initialize video decoding: {error}",
                retryable=True,
            )
        )
    try:
        if not capture.isOpened():
            return MediaProbeResult(
                abstention=Abstention(
                    "media_unreadable", "OpenCV could not open the uploaded video.", retryable=False
                )
            )

        frame_rate = float(capture.get(cv2.CAP_PROP_FPS))
        frame_count = int(round(capture.get(cv2.CAP_PROP_FRAME_COUNT)))
        width_px = int(round(capture.get(cv2.CAP_PROP_FRAME_WIDTH)))
        height_px = int(round(capture.get(cv2.CAP_PROP_FRAME_HEIGHT)))
        duration_ms = (
            int(round(frame_count * 1000.0 / frame_rate))
            if frame_count > 0 and math.isfinite(frame_rate) and frame_rate > 0
            else 0
        )
        metadata = MediaMetadata(
            path=media_path.resolve(),
            size_bytes=media_path.stat().st_size,
            duration_ms=duration_ms,
            width_px=width_px,
            height_px=height_px,
            frame_rate=frame_rate,
            frame_count=frame_count,
        )
        return MediaProbeResult(metadata=metadata, issues=validate_metadata(metadata, policy))
    except (OSError, TypeError, ValueError) as error:
        return MediaProbeResult(
            abstention=Abstention(
                "media_probe_failed", f"Video metadata could not be read: {error}", retryable=False
            )
        )
    finally:
        capture.release()
