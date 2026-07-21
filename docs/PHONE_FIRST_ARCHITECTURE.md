# ADR: phone-first capture, cloud analysis

Status: implemented; physical-device profiling and operational hardening remain.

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
- the grounded model review from selected evidence only.

## What “real-time” means

The user experience is immediate, but authoritative analysis is asynchronous. Live capture uses lightweight phone-side pose only to recognize attempt boundaries; Gabo's authoritative move-by-move analysis starts after the recording or selected window is finalized. Upload progress and durable processing states update while the job runs.

The browser can run an adaptive 3–9 fps framing/pose check and conservative attempt-end detector. It is advisory, sheds load on constrained devices, and never changes the authoritative result.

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

## Grounded review boundary

The CV worker returns deterministic `cv_evidence`. The web review service uses DeepSeek V4 Flash by default and supports an explicitly configured OpenAI provider. It sends only:

- the validated evidence JSON;
- at most 12 selected, comparison-balanced evidence images;
- strict instructions that separate observation from inference;
- a strict Structured Output schema.

The server rejects a mismatched contract version or any result that cites an unknown phase, frame, hold, or metric ID. Original videos are not sent to the review provider. Provider API keys never reach the browser.

## Mobile constraints

- Primary input is `<input type="file" accept="video/*">`; `capture="environment"` is a hint, not the only path.
- Accept MP4, MOV, M4V, and WebM in the browser; validate bytes and codecs on the server.
- Accept source videos up to 5 minutes and 500 MiB, while limiting authoritative analysis to an explicit 90-second attempt window.
- Use retryable 8 MiB R2 multipart uploads above 100 MiB; smaller clips keep the lower-overhead direct PUT path.
- Do not transcode or base64-encode videos on the phone.
- Do not store video blobs in React state, local storage, or IndexedDB.
- Persist only lightweight job/upload metadata so a returning tab can reconcile state.
- Use `playsinline`, muted synchronized playback, touch targets of at least 44px, and safe-area padding.
- Treat page backgrounding or disposal as normal; recovery cannot depend on continuous timers or sockets.

## Ownership

- You: `apps/web`, the facade, mobile recovery UX, grounded review generation, runtime validation, and evals.
- Gabo: authoritative normalization, CV, deterministic evidence, scoring proxies, and evidence-frame selection integrated through `infra/modal_app.py`.
- Shared approval: job/evidence contract versions, retention, thresholds, and final demo evidence.

## Acceptance gate

The remaining acceptance gate is a physical-device pass on iPhone Safari and Android Chrome covering capture/selection, pre-upload rejection, multipart recovery after backgrounding, authoritative completion, and either a validated review or explicit insufficient-evidence result without a desktop step.
