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

## Contract

`contracts.py` is a pydantic **mirror** of the shared `cv_evidence.json` schema
(source of truth: `packages/contracts/`, partner-owned, v0.1.0 pending freeze).
Sanity-check it with:

```powershell
python contracts.py
```
