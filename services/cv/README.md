# services/cv — deterministic evidence pipeline (Gabo)

Turns climbing videos into `cv_evidence.json`: landmarks, contacts, phases,
alignment and evidence frames. See `../../GABO_PLAN.md` for the day-by-day plan.

Currently: **single-attempt review timeline** (pipeline `cv-0.2.0` + review
reel). One command reproduces every demo artifact:

```powershell
cd services\cv
.\demo.ps1     # pipeline (self-checked) -> negative examples -> review reel
```

## Setup (Windows, once)

```powershell
winget install Gyan.FFmpeg     # then reopen the terminal so ffmpeg is on PATH

cd services\cv
py -3.12 -m venv .venv         # MediaPipe needs Python <= 3.12 (NOT the default 3.14)
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
pip install -e .             # expose sendsei_cv for tests and local imports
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

The document carries `pipeline_version` and `evidence_hash` (sha256 of its
canonical JSON, hash field excluded) so a demo artifact can be traced to the
exact pipeline output that produced it.

## Current local v0.2 path (no R2)

Run the same normalization, MediaPipe, contact, phase, metric, evidence-frame,
and v0.2 adapter code used by the Modal worker directly against local files:

```powershell
.venv\Scripts\python.exe run_local.py C:\path\attempt.mp4 `
    --route-map C:\path\route-map.json --out out\local
```

Add `--reference C:\path\successful.mp4` for comparison mode. The route map is
required because contact IDs are only meaningful against user-confirmed hold
polygons. This command deliberately bypasses R2 and does not make the legacy
v0.1 worker a production-compatible `ANALYSIS_PIPELINE_URL`.

To request the configured grounded review without Supabase persistence, run:

```powershell
cd ..\..\apps\web
node --env-file=.env.local --experimental-strip-types scripts\review-local.ts `
    ..\..\services\cv\out\local\cv_evidence.json `
    ..\..\services\cv\out\local\result.json
```

## Review reel

Chess.com-style review video rendered strictly from `cv_evidence.json` + the
normalized clip — hold polygons with active-contact highlighting, per-phase
pose sample, timeline bar (phase ticks, flag pins, ranked key-moment pins,
playhead), mechanical event banners with the flag's evidence frame inset, and
a top-out freeze quoting the limitation. No advice, causality, or narrative.

```powershell
.venv\Scripts\python.exe -m pipeline.render_review --evidence out\cv_evidence.json `
    --video spike\sucessTrim_norm.mp4 --out out\review_reel.mp4 --intro
```

Two runs on the same inputs produce a byte-identical MP4 (on the same
FFmpeg/x264 build — pin the build when deploying).

## Negative examples

`python -m pipeline.negatives --evidence out\cv_evidence.json --out
out\negative_examples.json` extracts every moment the pipeline downgraded or
abstained (low/insufficient phases and flags, non-confirmed contacts) plus
documented dataset gaps — grounding for when the GPT reviewer must qualify
rather than interpret.

## Legacy local fixture worker

`worker.app` is retained for local fixture and review-reel development. It is
comparison-only, implements the older v0.1 request surface, and is **not** a
compatible production `ANALYSIS_PIPELINE_URL`. Production uses
`infra/modal_app.py`, which runs this repository's Gabo CV pipeline against the
current v0.2 contract and supports standalone or comparison analysis.

For legacy fixture development only, FFmpeg must be on PATH:

```powershell
.venv\Scripts\python.exe -m uvicorn worker.app:app --port 8787
```

Endpoints: `POST /v1/analysis/jobs`, `PUT /v1/analysis/uploads/{asset}`,
`POST /v1/analysis/jobs/{id}/uploads-complete`, `GET /v1/analysis/jobs/{id}`,
`GET .../result`, plus frame/video serving for the review UI, and
`GET .../review-reel.mp4` (lazily rendered + cached; **proposed** addition to
the analysis-job contract, pending partner sign-off). Optional env:
`ANALYSIS_PIPELINE_TOKEN` (bearer auth), `REVIEW_URL` (web /api/reviews for the
model-grounded review), `REVIEW_SERVICE_TOKEN` (matching internal bearer token;
a labeled deterministic stub is used when either review setting is unset),
`HOLDS_PATH`, `WORKER_PUBLIC_URL`.

## Contract

`contracts.py` is a pydantic **mirror** of the shared `cv_evidence.json` schema
(source of truth: `packages/contracts/`, v0.2.0).
Sanity-check it with:

```powershell
python contracts.py
```
