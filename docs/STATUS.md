# Sendsei build status

Updated: 2026-07-21 — unified phone-first analysis path

## Production path

- The Next/Vercel app owns capture, authentication, job orchestration, upload recovery, and the review UI.
- `infra/modal_app.py` is the authoritative server analyzer. It runs Gabo's deterministic CV pipeline, including video normalization, MediaPipe pose extraction, contact/phase evidence, scoring proxies, selected evidence frames, and the v0.2 evidence contract.
- Source clips are private in R2. Jobs and upload authorization state are durable; large clips use bounded 8 MiB multipart uploads.
- The review BFF receives the structured CV evidence and selected evidence images, validates its JSON result, and rejects unknown phase, frame, hold, or metric references.
- DeepSeek Flash is the configured default review provider. OpenAI remains a supported explicit provider, with `gpt-5.6-terra` as its default model when selected.

The legacy `services/cv/worker/app.py` server is comparison-only and implements the older request surface. It remains useful for fixtures and review-reel development, but it is not a production `ANALYSIS_PIPELINE_URL`.

## Working capability

- [x] Record on a phone for up to five minutes or select an existing video.
- [x] Restrict authoritative processing to an explicit attempt window of at most 90 seconds.
- [x] Run adaptive browser pose feedback for framing and conservative attempt-end hints.
- [x] Support standalone failed-attempt analysis and optional failed/reference comparison.
- [x] Validate type, size, duration, dimensions, lighting, visible motion, route selection, and duplicate clips before upload.
- [x] Stream small uploads and use expiring multipart upload sessions above 100 MiB.
- [x] Normalize and sample uploaded video on the server, then run the Gabo CV pipeline.
- [x] Persist evidence, frames, job progress, results, and private playback authorization.
- [x] Produce deterministic phases, contact candidates, key moments, divergence candidates, 2D biomechanics proxies, and evidence hashes.
- [x] Render a chess-style move list with ranked moments, balance changes, supporting frames, cue/drill output, and synchronized video overlays.
- [x] Validate model output against the review schema and the exact IDs present in CV evidence.
- [x] Recover upload/job status after reconnecting or backgrounding the phone.

## Accuracy boundary

This is a working advisory prototype, not a force plate or 3D wall model. Wrist/foot proximity is a candidate contact unless the evidence supports more. Center of mass, support span, balance margin, moment arm, joint angles, and route graph edges are normalized 2D image-plane proxies. They do not prove force, torque, wall depth, grip quality, injury risk, or why a climber fell. The review must abstain when visibility or evidence quality is insufficient.

## Remaining production work

### Climbing intelligence

- [ ] Let the user drag and reshape detected hold polygons.
- [ ] Let the user correct ambiguous limb-to-hold contacts.
- [ ] Calibrate contact/phase thresholds on consented real phone recordings.
- [ ] Evaluate the earliest-divergence ranking against manually labeled attempts.

### Mobile and real-time performance

- [ ] Move all optional browser inference off the main UI thread where supported.
- [ ] Add physical-device profiling for iPhone HEVC/MOV and representative Android MP4 recordings.
- [ ] Measure capture-to-first-result latency and tune adaptive sampling per device/server load.
- [ ] Consider progress streaming instead of polling after the server pipeline is stable.

### Privacy and reliability

- [ ] Add a scheduled retention sweeper; access-time cleanup alone is incomplete.
- [ ] Add a visible “Delete my attempts” action and authenticated deletion endpoint.
- [ ] Add per-job/session authorization beyond possession of an unguessable job ID.
- [ ] Add integration tests against a real R2 multipart upload and a deployed Modal staging endpoint.

### Review quality and launch

- [ ] Run grounded-review hallucination and abstention evaluations for each enabled model tier.
- [ ] Select a consented hero attempt/reference pair and manually verify its first divergence.
- [ ] Replace remaining sample route content with consented production material.
- [ ] Complete launch metadata and an end-to-end physical-phone acceptance pass.

## Acceptance position

- Phone capture and upload: **working prototype**
- Authoritative server video/CV processing: **implemented; production-environment verification required after this commit**
- Standalone and comparison review: **implemented**
- Chess-style move analysis UI: **implemented first iteration**
- Grounded LLM review: **implemented with strict structured-output/reference validation**
- Large-file multipart ingestion: **implemented with expiry and bounded-part validation**
- Production privacy and operational hardening: **partial**
