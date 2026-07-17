# Sendsei build status

Updated: 2026-07-17

## In progress — your ownership

- [x] Initialize the root repository on `main`.
- [x] Create the web product structure.
- [x] Freeze the manual `cv_evidence.json` and `review.json` fixture at `0.1.0`.
- [x] Add contract-level reference validation.
- [x] Create the Home, Upload, Confirm, and Review product surfaces.
- [x] Load the manual fixture in the Review UI.
- [x] Build a phone-first capture flow with rear-camera and library selection.
- [x] Validate type, size, duration, resolution, and duplicate clips on-device.
- [x] Define the direct-upload and durable analysis-job contract.
- [x] Add the provider-neutral web-to-worker facade and status recovery UI.
- [x] Add the GPT-5.6 Structured Output review service with ID validation.
- [x] Load validated real job results in the Review UI.
- [x] Add live phone camera-quality checks and local sampled-frame validation.
- [x] Add bounded upload retries and background/reconnect recovery.
- [x] Add D1 job metadata, R2 asset verification, retention, and upload-signing boundaries.
- [x] Add real synchronized video playback with phase-aware alignment and evidence-only overlays.
- [x] Add authoritative CV media probing, deterministic sampling, and MediaPipe VIDEO-mode pose groundwork.
- [ ] Configure `ANALYSIS_PIPELINE_URL` and connect Gabo's worker implementation.
- [ ] Configure scoped R2 S3 signing credentials and wire the signing boundary into the pipeline API.
- [ ] Supply the official Pose Landmarker model and run the first consented clip pair through the CV service.
- [ ] Configure the server-side OpenAI API key and run the first real evidence review.
- [ ] Replace synthetic stages with the two consented demo clips.
- [ ] Confirm the single product sentence, demo correction, and success definition with Gabo.
- [ ] Open the submission draft and add final hackathon metadata.

## Waiting on shared decisions

- Final failed/reference video pair and explicit permission.
- Agreed definition of the demo's first divergence.
- Joint approval of contract version `0.1.0`.
- Final safety and limitation wording.

## Pipeline and deployment work now authorized

- `services/cv` groundwork is active and tested.
- `infra` remains deployment-specific.
- FFmpeg normalization and the full MediaPipe model run remain pending.
- Landmark, contact, phase, and evidence-frame generation
- R2, Modal, and Postgres

## Integration contract

Gabo can replace the sample evidence document with pipeline output as long as it conforms to `packages/contracts/schemas/cv-evidence.schema.json`. The frontend rejects reviews that cite unknown frame, phase, hold, or metric IDs.
