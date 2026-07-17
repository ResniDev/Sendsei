# ADR: phone-first capture, cloud analysis

Status: accepted for frontend groundwork; worker/storage details require Gabo's approval.

## Decision

Sendsei is a mobile web product. A climber can record or select both clips, upload them, confirm the route, watch progress, and read the review entirely from a phone. No personal computer is required.

The phone is responsible for:

- rear-camera capture or Photos/files selection;
- advisory checks for type, size, duration, and framing;
- direct upload to short-lived signed URLs;
- route confirmation, progress, recovery, and review playback.

Cloud services are responsible for:

- authoritative media validation and orientation handling;
- audio removal and normalization;
- pose extraction, contacts, phases, alignment, and evidence frames;
- the grounded OpenAI review from selected evidence only.

## What “real-time” means

The user experience is immediate, but authoritative analysis is asynchronous. Upload progress and durable processing states update while the job runs. The target is a review within one to three minutes after upload—not continuous live biomechanical claims while someone climbs.

An optional browser-side framing check may later sample a few frames per second in a Web Worker. It is advisory, disabled on constrained devices, and never changes the authoritative result.

## Web-to-worker boundary

The web app exposes a provider-neutral facade:

```text
POST /api/analysis/jobs
GET  /api/analysis/jobs/{job_id}
POST /api/analysis/jobs/{job_id}/uploads-complete
```

The create response returns an opaque job ID plus signed upload targets. Video bytes go from the phone directly to object storage; they never pass through the web runtime. The upstream worker URL and credentials remain server-only configuration.

The durable job state machine should cover:

```text
awaiting_upload → uploading → queued → normalizing → extracting_pose
→ aligning → generating_review → complete
```

Terminal alternatives are `insufficient_evidence`, `failed`, and `deleted`. Every response includes a stable state, stage progress, suggested retry delay, and a safe error with `retryable` when applicable.

## OpenAI boundary

The CV worker returns deterministic `cv_evidence`. The web review service sends GPT-5.6 only:

- the validated evidence JSON;
- at most 12 selected evidence-frame URLs;
- strict instructions that separate observation from inference;
- a strict Structured Output schema.

The server rejects any result that cites an unknown phase, frame, hold, or metric ID. Original videos are not sent to OpenAI. The API key never reaches the browser.

## Mobile constraints

- Primary input is `<input type="file" accept="video/*">`; `capture="environment"` is a hint, not the only path.
- Accept MP4, MOV, M4V, and WebM in the browser; validate bytes and codecs on the server.
- Limit each clip to 45 seconds and 100 MB.
- Do not transcode or base64-encode videos on the phone.
- Do not store video blobs in React state, local storage, or IndexedDB.
- Persist only lightweight job/upload metadata so a returning tab can reconcile state.
- Use `playsinline`, muted synchronized playback, touch targets of at least 44px, and safe-area padding.
- Treat page backgrounding or disposal as normal; recovery cannot depend on continuous timers or sockets.

## Ownership

- You: `apps/web`, the facade, mobile recovery UX, OpenAI review generation, runtime validation, and evals.
- Gabo: signed-upload implementation, object storage, normalization, CV, deterministic evidence, and durable worker state.
- Shared approval: job/evidence contract versions, retention, thresholds, and final demo evidence.

## Acceptance gate

The phone-first groundwork is credible when iPhone Safari and Android Chrome can select or record both clips, reject invalid clips before upload, upload directly, recover after backgrounding, poll a durable job, and render either a validated review or an explicit insufficient-evidence state without any desktop step.
