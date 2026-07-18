# services/cv — deterministic evidence pipeline (Gabo)

Turns climbing videos into `cv_evidence.json`: landmarks, contacts, phases,
alignment and evidence frames. See `../../GABO_PLAN.md` for the day-by-day plan.

Currently: **Phase 0 spike** (normalize → pose → visual check).

## Setup (Windows, once)

```powershell
winget install Gyan.FFmpeg     # then reopen the terminal so ffmpeg is on PATH

cd services\cv
py -3.12 -m venv .venv         # MediaPipe needs Python <= 3.12 (NOT the default 3.14)
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python spike\download_model.py # Pose Landmarker Heavy (~30 MB)
```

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
