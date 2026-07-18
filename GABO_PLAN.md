# Gabo track — CV, processing and infrastructure plan

**Owner:** Gabo. **Scope:** everything that turns two videos into deterministic, reproducible evidence.
**Companion docs:** `BUILD_PLAN_YOU_GABO.md` (shared plan), `SENDSEI_TECH_STACK.md` (architecture decisions), `SENDSEI_HACKATHON_STRATEGY.md` (product/rules).

## Status — updated Jul 18

**Done**

- [x] Environment: FFmpeg, Python 3.12 venv, MediaPipe Heavy model. OpenAI credits requested.
- [x] Phase 0 spike (`services/cv/spike/`): normalize, pose extraction, contact-sheet visualizer, overlay video renderer (`render_video.py`).
- [x] Pose gate **passed** on the real reference clip (`sucessTrim`, 35.6 s): pose in 91% of frames, hands/feet track credibly.
- [x] Contract mirror (`contracts.py`) aligned with the frozen `cv-evidence.schema.json` 0.1.0; round-trips the partner's fixture.
- [x] Phase 1 pipeline (`services/cv/pipeline/`): smoothing, contact detection with reasons, phase segmentation, evidence quality, 2D metrics, contract-valid `cv_evidence.json` + annotated evidence frames.
- [x] Demo hold map (`data/holds.demo.json`) authored from dwell-cluster analysis — **pending human confirmation** against `data/wall_dwell.png`.
- [x] Local analysis worker (`services/cv/worker/`, FastAPI) implementing `analysis-job.schema.json`: jobs, dev uploads, progress stages, media serving, result with review (GPT via `REVIEW_URL` or labeled stub). Smoke-tested end to end; path-traversal hardened. Web connects via `ANALYSIS_PIPELINE_URL=http://127.0.0.1:8787`.
- [x] **Pivot (Jul 18): single-attempt chess.com-style analysis timeline is the demo** — no failed clip is obtainable, so BetaDiff is deferred; the pipeline now produces per-phase evidence rich enough for a phase-by-phase review timeline, and GPT (or the labeled stub) writes the annotations.
- [x] Phase tuning (`pipeline/contacts.py`, `phases.py`): regrab merge (same limb+hold within 700 ms, count kept as data), micro-phase merge (foot-shuffle + A→B→A bounces), all deterministic.
- [x] Top-out truncation (`pipeline/topout.py`): finish-hold rule, else topmost-hand-hold descent rule; descent is no longer analyzed, with a timestamped limitation. H8 marked `role:"finish"` (pending hold-map confirmation).
- [x] Per-phase metrics: DUR, REGRABS, PAUSE, HIPDRIFT, SWAY — each with formula in its description.
- [x] Timeline flags (`pipeline/timeline.py`): `regrab | long_dwell | quick_execution | high_sway | low_visibility | crux_candidate`, fixed thresholds, evidence quality + reasons, plus a top-3 `key_moments` ranking. All additive within frozen contract v0.1.0 (phase objects are free-form).
- [x] Evidence frames per flagged moment; `run.py --self-check` determinism gate (two runs byte-identical). Pipeline version `cv-0.2.0`.
- [x] Worker stub review now emits deterministic `timeline_marks` from the flags and anchors `first_divergence` on the top key moment — demo is presentable with zero API keys; partner connects `REVIEW_URL`/OpenAI key and GPT annotations swap in over the same data.
- [x] **Review reel** (`pipeline/render_review.py`): chess.com-style MP4 rendered strictly from `cv_evidence.json` + the normalized clip — hold polygons with active-contact highlighting, per-phase pose sample, timeline bar (progress fill, phase ticks, flag pins with fixed glyph/color per kind, ranked key-moment pins, playhead, contact-state line), mechanical banner cards with the flag's evidence frame inset, top-out freeze quoting the limitation, optional intro card. Byte-identical across runs; shared drawing helpers extracted to `pipeline/draw.py` without changing evidence-frame output.
- [x] `evidence_hash` (sha256 of canonical JSON) stamped into the document; worker re-stamps after rewriting frame URLs. UTF-8 read fix in `io.py` (route name was mojibake on Windows, and Windows/Linux runs would have differed).
- [x] Negative-examples pack (`pipeline/negatives.py`): every downgraded/abstained moment + documented dataset gaps, for the GPT reviewer's abstain behavior.
- [x] `demo.ps1` — one command reproduces pipeline (self-checked) + negatives + reel.
- [x] Worker `GET /v1/analysis/jobs/{id}/review-reel.mp4` (lazy render + cache) — **proposed** contract addition, pending partner sign-off.
- [x] `infra/` scaffolding code-complete (Modal app, R2 presign + CORS, Supabase schema, runbook) — **not deployed**; deploy is the Jul 20 task.

**Blocked / pending**

- [ ] **Failed-attempt clip** — still the gap for BetaDiff. The failed slot carries duplicate data, clearly labeled in `limitations`. Timeline data shape is per-attempt, so a failed attempt slots in later and divergence becomes "compare two timelines".
- [ ] Phase 2 BetaDiff — deferred until a real failed clip exists.
- [ ] Jul 20 infra: R2, Modal deploy, Supabase job store, retention/deletion (local worker stands in meanwhile).
- [ ] Shared decisions with partner: demo pivot sign-off (single-attempt timeline as hero flow), `timeline_marks` item shape for v0.2.0 (`{time_ms, phase_id, kind, text, metric_ids, evidence_quality}`), hold map confirmation incl. H8 as finish, contact `status` vocabulary.

---

## 1. Mission

Convert a failed attempt and a reference attempt on the same boulder into a **valid `cv_evidence.json`**: landmarks, contacts, phases, alignment, divergence candidates and evidence frames — all deterministic, timestamped and inspectable. GPT-5.6 (partner's side) only *explains* this evidence; it never creates it.

**The pipeline never outputs:**

- force, load, grip strength or joint stress;
- injury observations or diagnosis;
- true 3D / center of mass claims (only "projected body-center proxy");
- definitive causality or send probability;
- narrative conclusions — only reasons + evidence + quality.

Every event keeps: source timestamps, landmark IDs, formula, and evidence quality `high | medium | low | insufficient` with explicit reasons (e.g. `"right hand hidden for 18 frames"`). Never an uncalibrated confidence percentage.

## 2. Ownership and collaboration rules

- **Exclusive to me:** `services/cv/`, `infra/`. I never touch `apps/web/` or `packages/contracts/` directly.
- **Shared (both must approve):** `cv_evidence.json` / `review.json` structure, "first divergence" definition, contact/evidence thresholds, demo videos, scope increases. Propose contract changes in a short issue/message first.
- **Branches:** `gabo/pose`, `gabo/pipeline`, `gabo/betadiff`, `gabo/infra`. Small, merged to `main` at least twice a day, never older than one day.
- Every merge leaves the demo working (fixture or real pipeline).
- `services/cv/contracts.py` is a **mirror** of the shared contract in `packages/contracts/` — if they diverge, the shared one wins and I update the mirror.

## 3. Environment setup (Windows 10, this machine)

```powershell
# FFmpeg (system dependency — used via subprocess, not OpenCV decoding)
winget install Gyan.FFmpeg

# Python: MediaPipe requires <= 3.12 (3.14 is this machine's default — do NOT use it)
cd services/cv
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Pose model (~30 MB, one time)
python spike/download_model.py
```

**Accounts to create today (no code against them until Jul 20):** Modal, Cloudflare R2, Supabase.
**⚠️ OpenAI $100 credit request deadline: TODAY Jul 17, 12:00 PM Pacific / 3:00 PM Bolivia.**

## 4. Day-by-day plan

### Jul 17 — Phase 0: spike + protect the project

**Blocking, non-technical, do first:**

- [ ] **Record/obtain the hero video pair** — failed + successful attempt, *same boulder*, fixed camera (tripod, roughly perpendicular, no movement between attempts), whole climber + route visible, explicit permission from everyone filmed. 10–45 s each.
- [ ] Local backup of both originals (outside the repo).
- [ ] With partner: agree one product sentence, one demo correction, one success definition; freeze `cv_evidence.json` + `review.json` **v0.1.0**.
- [ ] Request OpenAI credits before 3 PM Bolivia; create Modal/R2/Supabase accounts.

**Technical spike (runs on any placeholder clip until the hero pair exists):**

- [ ] `spike/normalize.py` → H.264, 720p, 30 FPS, `yuv420p`, `faststart`, audio stripped.
- [ ] `spike/extract_pose.py` → MediaPipe Pose Landmarker **Heavy**, VIDEO mode, 1 pose, segmentation off, first 50–100 frames → `landmarks.json` (timestamp, 33 normalized landmarks, visibility/presence, usable-pose flag). Raw, no smoothing yet.
- [ ] `spike/visualize.py` → skeleton contact sheet PNG; **visually check hands and feet tracking** on both hero clips.

**Exit gate:** MediaPipe produces usable landmarks on both hero clips; the fixture loads in the partner's frontend; both agree on the demo's divergence definition. If MediaPipe fails for long stretches, try ViTPose-L *for these clips only* before changing any architecture.

### Jul 18 — Phase 1: deterministic pipeline (no UI)

Build `services/cv/pipeline/` on top of the spike:

1. Full-video normalization + frame extraction (FFmpeg).
2. Landmarks for the whole clip; conservative smoothing (One Euro or Savitzky–Golay) **only on high-visibility tracks**; keep raw landmarks alongside for inspection.
3. Read a manual hold-polygon file (`holds.json`: `hold_id`, `polygon[]` normalized, `role`).
4. Hand/foot area-of-interest ∩ hold polygon → overlap series. Contact = persistent overlap (~0.5 s start threshold) + low endpoint velocity; shorter overlaps stay as `candidate`.
5. Contact states: `candidate | confirmed | uncertain`, each with reasons.
6. Segment **phases** whenever the limb→hold contact state changes.
7. Export `cv_evidence.json` v0.1.0 that validates against `contracts.py`.
8. Export evidence frames with **stable IDs** (`F-104`, `R-097`) around every contact event.

**Exit gate:** JSON validates against the same contract the frontend fixture uses; timestamps reproducible run-to-run; for any contact I can show *why* it is high/medium/low.

### Jul 19 — Phase 2: BetaDiff (real divergence)

1. Represent each attempt as a sequence of stable limb→hold contact states.
2. Find the common contact prefix of failed vs reference.
3. Align equivalent phases by hold IDs (events first, not time).
4. Constrained DTW **only inside a matched phase** (normalized phase time).
5. Divergence candidates, each with reasons + evidence, never a narrative:
   - different next limb/hold;
   - different foot/hand order;
   - material timing difference;
   - different 2D trajectory with good visibility.
6. Quick confirm/correct step (fast UI or plain JSON edit) so both of us can fix ambiguous contacts on the demo pair.

**Ambos, frame by frame:** verify the selected first divergence is *observable*, pick the 8–12 frame pairs GPT-5.6 actually needs, freeze contract **v0.2.0**.

**Exit gate:** pipeline surfaces the same divergence we identified manually; the system **abstains** when the relevant limb is occluded.

### Jul 20 — Phases 3–4: evidence for GPT + real infrastructure

**Evidence for the model (supports partner's GPT work):**

- Render the 8–12 annotated frame pairs with legible IDs burned in.
- Every metric linked to its formula and timestamps.
- Add pipeline version + evidence hash to the JSON.
- Build negative examples: hidden hand, uncertain contact, moved camera.

**Infrastructure (`infra/`):**

1. Private R2 bucket; CORS restricted to the exact deployed origin.
2. Presigned `PUT` (~5 min, UUID key, exact content type). Browser → R2 directly; **no video ever transits Vercel** (4.5 MB function limit).
3. Post-upload `HEAD` validation of size/type before creating the job.
4. Modal worker deployed (one image: FFmpeg + MediaPipe + pipeline); invoked with object keys, never video bytes.
5. Supabase Postgres: `routes`, `attempts`, `analyses`, `consents`, job state. Analyses as JSON — no per-frame rows.
6. Polling + retries + idempotency (re-running a job must not duplicate anything).
7. Deletion: immediate Delete Attempt endpoint + lifecycle rules — source 24–48 h, derivatives 7 days, consented demo pair kept separately.
8. Limits: 45 s, 100 MB, one active job per session.

**Exit gate:** clean browser + mobile network works; cached demo survives Modal/R2/OpenAI being down.

### Jul 21 — Phase 5: freeze and reproducibility

- Freeze pipeline version and pin all dependencies.
- License notices for MediaPipe, OpenCV, FFmpeg (and exact FFmpeg build).
- Cached fixtures (landmarks, metrics, frames, GPT response) committed + local backup.
- Minimal logs: job ID, latency, failure reason.
- Prove a **clean deploy reproduces the demo**. No new features. Code freeze hours before 8 PM Bolivia.

## 5. Risks and fallbacks

| Risk | Signal | Fallback |
|---|---|---|
| MediaPipe long tracking failure under occlusion | Skeleton disappears/teleports for >1–2 s on hero clips | ViTPose-L on the hero clips only; never a full re-architecture |
| Contact thresholds wrong for these holds | Contacts flicker or miss obvious grabs | Manual confirmation step is a *product feature* — correct the demo pair by hand |
| Hero pair unusable (framing, lighting, permission) | Phase 0 visual check fails | Re-record today; keep placeholder-clip development unblocked meanwhile |
| Modal/R2 setup burns time | >90 min blocked | Run worker locally, serve files from disk; infra is Jul 20, not earlier |
| Camera moved between attempts | Overlays misaligned between clips | 4 stable wall-anchor clicks → planar homography registration |

**90-minute rule:** blocked >90 min → document the failure, ask partner for 15 min, switch to fixture/manual correction/cached result, keep the hero flow moving.

**My sacrifice order (never sacrifice the hero flow):** automatic contact correction → sophisticated hold editor → persistence/accounts. Never cut: synchronized evidence, first divergence with evidence, reproducible cached demo.

## 6. Definition of Done (every Gabo deliverable)

- Works on the hero pair.
- Has an error/insufficient-evidence state.
- Respects the frozen shared contract.
- Introduces no forbidden claims.
- Merged to `main`.
- **My partner can demo it without me.**
