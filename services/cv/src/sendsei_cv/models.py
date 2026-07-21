"""Dependency-free result types shared by the CV stages."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal


@dataclass(frozen=True)
class Abstention:
    """A deliberate refusal to manufacture analysis from unavailable evidence."""

    code: str
    message: str
    retryable: bool


@dataclass(frozen=True)
class MediaIssue:
    code: str
    message: str


@dataclass(frozen=True)
class MediaMetadata:
    path: Path
    size_bytes: int
    duration_ms: int
    width_px: int
    height_px: int
    frame_rate: float
    frame_count: int


@dataclass(frozen=True)
class MediaProbeResult:
    metadata: MediaMetadata | None = None
    issues: tuple[MediaIssue, ...] = ()
    abstention: Abstention | None = None

    @property
    def valid(self) -> bool:
        return self.metadata is not None and not self.issues and self.abstention is None


@dataclass(frozen=True)
class FrameSample:
    frame_id: str
    timestamp_ms: int
    bgr_image: Any = field(repr=False, compare=False)


@dataclass(frozen=True)
class SampleBatch:
    requested_timestamps_ms: tuple[int, ...]
    frames: tuple[FrameSample, ...] = ()
    limitations: tuple[str, ...] = ()
    abstention: Abstention | None = None

    @property
    def usable(self) -> bool:
        return bool(self.frames) and self.abstention is None


@dataclass(frozen=True)
class PoseLandmark:
    index: int
    name: str
    x: float
    y: float
    z: float
    visibility: float
    presence: float


@dataclass(frozen=True)
class PoseFrame:
    frame_id: str
    timestamp_ms: int
    landmarks: tuple[PoseLandmark, ...]
    usable_pose: bool
    mean_visibility: float


@dataclass(frozen=True)
class PoseBatch:
    status: Literal["completed", "abstained"]
    pipeline_version: str
    frames: tuple[PoseFrame, ...] = ()
    limitations: tuple[str, ...] = ()
    abstention: Abstention | None = None
