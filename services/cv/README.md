# Sendsei CV groundwork

This package is the deterministic boundary between uploaded videos and later climbing analysis. It does three things today:

1. re-probes and validates an uploaded video instead of trusting browser metadata;
2. selects stable, bounded frame timestamps and decodes those frames with OpenCV;
3. runs MediaPipe Pose Landmarker in `VIDEO` mode and exports normalized 2D landmarks with visibility and presence.

It never invents evidence. Missing media, an unavailable decoder, a missing model, an unavailable MediaPipe runtime, and insufficient pose visibility all produce an explicit `abstained` result with a machine-readable reason.

## Local setup

Use Python 3.11 or 3.12 for the full MediaPipe runtime:

```powershell
cd services/cv
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -e ".[runtime,dev]"
```

Place the official Pose Landmarker Heavy `.task` file outside source control, for example at `models/pose_landmarker_heavy.task`. The package deliberately does not download a model at runtime.

The dependency-free unit suite does not need OpenCV, MediaPipe, or a model:

```powershell
$env:PYTHONPATH = "src"
python -m unittest discover -s tests -v
```

## Pipeline boundary

```python
from pathlib import Path

from sendsei_cv import MediaPolicy, MediaPipePoseAdapter, inspect_video, sample_video

video = Path("attempt.mp4")
probe = inspect_video(video, policy=MediaPolicy())
if probe.abstention:
    # Map the reason to analysis_failed / unsupported_video as appropriate.
    raise RuntimeError(probe.abstention.message)

samples = sample_video(video, duration_ms=probe.metadata.duration_ms, sample_count=75)
pose = MediaPipePoseAdapter(Path("models/pose_landmarker_heavy.task")).analyze(samples)
if pose.status == "abstained":
    # Surface "insufficient visibility"; do not create coaching feedback.
    raise RuntimeError(pose.abstention.message)
```

Defaults mirror the shared `0.1.0` upload contract: 45 seconds maximum, 100 MiB maximum, one pose, segmentation disabled, and 75 reproducible samples. Client-side quality scores remain advisory; this service is authoritative for media validity.

The adapter exports image-normalized `x`, `y`, and model-relative `z` values. The values are not calibrated wall depth or true 3D biomechanics.

