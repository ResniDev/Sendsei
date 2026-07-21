# Sendsei build status

Updated: 2026-07-17 — color-locked adaptive biomechanics iteration

## Real capability now

- [x] Run capture, analysis, upload, status, and real-video review from a phone browser.
- [x] Analyze one attempt without requiring a successful reference, while retaining optional failed/reference comparison.
- [x] Prioritize a pause, candidate hand/foot transition, or peak visible-motion moment in a single-attempt review.
- [x] Upload and retain exactly one source video for standalone jobs rather than duplicating it as a reference.
- [x] Validate clip type, size, duration, dimensions, duplicates, lighting, detail, and visible pixel motion before upload.
- [x] Run bundled MediaPipe Pose Landmarker Lite on-device with explicit abstention when decoding, visibility, or runtime support is insufficient.
- [x] Run an optional adaptive 3–9 fps live 2D pose overlay during camera setup, with measured inference latency and load shedding on constrained phones.
- [x] Cache route sample frames and OKLab target-distance planes, debounce route sensitivity edits, and reuse one warm batch pose runtime between clips.
- [x] Concentrate the bounded pose sample budget around measured motion transitions and keep long-clip contact windows cadence-aware.
- [x] Persist compact pose evidence separately from job metadata with request hashes and idempotency-conflict protection.
- [x] Upload both source videos to hosted R2 storage, verify expected bytes, and persist durable job state in D1.
- [x] Retry temporary transfer failures and reconcile job status after phone backgrounding or reconnecting.
- [x] Render uploaded videos with synchronized playback, evidence-only skeleton overlays, phases, limitations, one cue, and one drill.
- [x] Calculate coarse image-plane elbow/knee angles, hip travel, wrist-span ratio, and torso lean.
- [x] Calculate joint-angle ranges, torso-angle change, weighted projected body-center travel, candidate support span, signed balance margin, and a normalized gravity moment-arm proxy.
- [x] Draw projected body center, candidate support span, and moment-arm overlays in the review player and expose phase-specific biomechanics metrics.
- [x] Rank a projected support excursion as a standalone priority moment when the body-center proxy is visibly outside multiple stationary endpoint candidates.
- [x] Keep visible hold silhouette classification separate from grip type; endpoint-only zones abstain, and grip type remains unknown without a real hold crop or user confirmation.
- [x] Detect stationary visible wrist/foot endpoint zones as `candidate` or `ambiguous`; never label them confirmed contacts.
- [x] Cluster nearby endpoint zones from both attempts into stable shared candidate-hold IDs.
- [x] Compare candidate contact sequences only after at least one matching shared contact and surface the first differing candidate event.
- [x] Detect perceptual route-color swatches on-device, vectorize stable color components, and require a user-confirmed route before new analysis jobs.
- [x] Exclude off-color endpoint zones from contacts, support metrics, divergence evidence, and beta planning while allowing explicit neutral-volume exceptions.
- [x] Build a deterministic 2D beta graph, prioritizing an observed successful-reference sequence and abstaining when visible pose scale is insufficient.
- [x] Calibrate computed graph edges against visible limb segments, build observed edges only from same-limb transitions, and exclude failed-attempt edges from computed path search.
- [x] Fall back to pose-shape or pixel-motion timing when shared contact evidence is not defensible.
- [x] Deny expired video playback and opportunistically clean expired videos and private pose evidence when a job is accessed.
- [x] Keep review references constrained to known phase, frame, hold, and metric IDs.

## Important truth about the current analyzer

The current analyzer is a functional phone-first prototype. Sparse video frames are decoded and analyzed in the browser before upload. The hosted path stores and verifies either one standalone attempt or an attempt/reference pair, then produces a deterministic review from the compact phone motion/pose evidence.

It does **not** yet run authoritative frame-by-frame CV over the uploaded source video. New jobs use user-confirmed color-segmented wall polygons, but wrist/foot proximity remains a candidate physical contact rather than proof of contact. Projected support, balance margin, moment arm, and beta edges are normalized 2D proxies—not force, torque, wall depth, grip quality, or proof of why a climber fell. The current three phases remain broad setup, movement, and settle windows.

## Required next work — ordered

### Critical climbing intelligence

- [x] Extract sampled wall frames and connect route confirmation to each new upload.
- [x] Let the user confirm, add, include, or exclude actual hold polygons and neutral exceptions.
- [x] Match candidate hand/foot zones against the confirmed shared route map.
- [ ] Let the user drag and reshape detected hold polygons.
- [ ] Let the user correct ambiguous limb-to-hold contacts.
- [ ] Segment phases from stable contact-state changes rather than three generic motion windows.
- [ ] Align equivalent phases by shared hold IDs and compare timing/pose inside those phases.
- [ ] Select the earliest defensible contact or body-shape divergence, with abstention under occlusion.

### Authoritative media and pose pipeline

- [ ] Decode, rotate, normalize, and sample uploaded video on the server.
- [ ] Run denser VIDEO-mode pose tracking and conservative temporal smoothing over uploaded clips.
- [ ] Revalidate or replace phone evidence with reproducible server evidence and stable timestamps.
- [ ] Generate selected evidence frames around contact transitions.
- [ ] Test real iPhone HEVC/MOV and Android MP4 recordings on physical devices.
- [ ] Move heavy browser inference off the main UI thread where supported.

### Storage, privacy, and reliability

- [ ] Add a scheduled retention sweeper; access-time cleanup is active but is not a complete scheduler.
- [ ] Add a visible “Delete my attempts” action and authenticated deletion endpoint.
- [ ] Add job/session authorization beyond possession of an unguessable job ID.
- [ ] Move large uploads to short-lived direct-to-storage signed URLs or document the hosted streaming boundary.
- [ ] Add true chunked/resumable upload for large or interrupted phone transfers.

### Grounded review and demo

- [ ] Wire the structured OpenAI review service into completed hosted jobs with deterministic fallback.
- [ ] Configure hosted OpenAI credentials and run hallucination/abstention evals.
- [ ] Select the consented failed/reference hero pair and manually verify its first divergence.
- [ ] Replace sample holds and synthetic review content with the consented demo route.
- [ ] Make the final judge-facing deployment accessible and complete hackathon metadata.

## Current acceptance position

- Phone-only capture and completed review: **working prototype**
- Standalone game review without a successful send: **working prototype**
- Durable ingestion and playback: **working prototype**
- 2D pose and coarse biomechanics: **working, advisory**
- Projected body-center/support/moment-arm mechanics: **working, advisory 2D proxies**
- Visible hold shape and grip type: **schema + abstention groundwork; real hold crops not implemented**
- Shared candidate hold/contact sequence: **groundwork working, unconfirmed**
- Color-locked route understanding and corrected hold membership: **working prototype**
- Contact-driven phase alignment and true BetaDiff: **not implemented**
- Authoritative server video analysis: **not implemented**
- Production privacy/authentication: **partial**

## Shared decisions still required

- Final failed/reference demo videos and explicit permission.
- Manually agreed first divergence for the demo pair.
- Contact confidence thresholds and correction UX.
- Final retention, safety, and limitation wording.
