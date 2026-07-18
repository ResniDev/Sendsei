# Sendsei CV — deterministic evidence pipeline

This package is the deterministic boundary between uploaded videos and later climbing analysis. It does three things today:

1. re-probes and validates an uploaded video instead of trusting browser metadata;
2. selects stable, bounded frame timestamps and decodes those frames with OpenCV;
3. runs MediaPipe Pose Landmarker in `VIDEO` mode and exports normalized 2D landmarks with visibility and presence.

It never invents evidence. Missing media, an unavailable decoder, a missing model, an unavailable MediaPipe runtime, and insufficient pose visibility all produce an explicit `abstained` result with a machine-readable reason.

## Local setup

Use Python 3.11 or 3.12 for the full MediaPipe runtime. FFmpeg must be on your `PATH` for the local worker and video-processing spike.

```powershell
cd services/cv
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python spike\download_model.py
```

The model is downloaded outside source control by the helper. You can also place an official Pose Landmarker Heavy `.task` file at `models/pose_landmarker_heavy.task` manually.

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

## Phase 0 spike

Drop any short clip (the hero videos once they exist; any human-motion clip meanwhile)
at `spike\sample.mp4`, then:

```powershell
cd spike
python normalize.py sample.mp4                            # -> sample_norm.mp4 (720p/30fps/no audio)
python extract_pose.py sample_norm.mp4                    # -> sample_norm.landmarks.json (first 100 frames)
python extract_pose.py sample_norm.mp4 --all              # whole clip
python visualize.py sample_norm.mp4 sample_norm.landmarks.json   # -> sample_norm.sheet.png
```

Open the `.sheet.png` contact sheet: green = hands, cyan = feet, red dots =
low-visibility landmarks. **Phase 0 gate:** hands and feet track credibly on
both hero clips.

## Pipeline (Phase 1)

Deterministic single-attempt analysis: landmarks + hold polygons -> contacts ->
phases -> metrics -> contract-valid `cv_evidence.json` + annotated frames.

```powershell
.venv\Scripts\python.exe -m pipeline.run --landmarks spike\sucessTrim_norm.landmarks.json `
    --holds data\holds.demo.json --video spike\sucessTrim_norm.mp4 --out out
```

The demo hold map (`data/holds.demo.json`) was authored from dwell-cluster
analysis (`data/wall_dwell.png` shows the clusters over the wall frame) and is
**pending human confirmation**.

## Worker (ANALYSIS_PIPELINE_URL)

Local implementation of the `analysis-job.schema.json` contract that
`apps/web` forwards to. FFmpeg must be on PATH.

```powershell
.venv\Scripts\python.exe -m uvicorn worker.app:app --port 8787
```

Point the web app at it with `ANALYSIS_PIPELINE_URL=http://127.0.0.1:8787`.
Endpoints: `POST /v1/analysis/jobs`, `PUT /v1/analysis/uploads/{asset}`,
`POST /v1/analysis/jobs/{id}/uploads-complete`, `GET /v1/analysis/jobs/{id}`,
`GET .../result`, plus frame/video serving for the review UI. Optional env:
`ANALYSIS_PIPELINE_TOKEN` (bearer auth), `REVIEW_URL` (web /api/reviews for the
GPT-grounded review; a labeled deterministic stub is used when unset),
`HOLDS_PATH`, `WORKER_PUBLIC_URL`.

## Contract

`contracts.py` is a pydantic **mirror** of the shared `cv_evidence.json` schema
(source of truth: `packages/contracts/`, partner-owned, v0.1.0 pending freeze).
Sanity-check it with:

```powershell
python contracts.py
```
