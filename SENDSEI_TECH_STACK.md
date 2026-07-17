# Sendsei — recommended technical architecture

**Decision:** ship **Sendsei — Game Review for Climbing** as a mobile-first web application with asynchronous video analysis. BetaDiff is the paired-attempt evidence engine, not the product name. Keep native realtime computer vision as a post-hackathon path.

## Final stack

| Layer | Choice | Responsibility |
|---|---|---|
| Product UI | Next.js, React, TypeScript | Recording/upload, hold confirmation, synchronized review, BetaDiff comparison, responsive PWA shell |
| Exact visuals | HTML video + SVG overlay | Skeleton, hold map, contact lines, body-center proxy, Control Trend, annotations |
| CV service | Python worker on Modal; thin FastAPI/job boundary | Decode video, pose inference, smoothing, event detection, frame selection, measurements |
| Video processing | FFmpeg + OpenCV | Normalize orientation/FPS, extract frames, create thumbnails and annotated preview assets |
| Pose | MediaPipe Pose Landmarker Heavy | 33 landmarks with per-landmark presence/visibility; server-side VIDEO mode, one climber, segmentation off |
| Numerical analysis | NumPy + SciPy | Filtering, angles, velocities, pauses, contact candidates, attempt alignment |
| AI analysis | OpenAI Responses API | Terra low/medium for iteration and evals; Sol medium for the final Deep Review/demo |
| Voice stretch | OpenAI Realtime API + `gpt-realtime-2.1` over WebRTC | Post-analysis spoken questions and concise coaching debrief |
| Video/object storage | Cloudflare R2 Standard | Original clips, selected frames, thumbnails, and optional normalized video; direct uploads and automatic deletion |
| Metadata | Supabase Postgres only (optional) | Attempts, routes, hold maps, job state, object keys, analysis JSON; do not store video in Supabase |
| Deployment | Vercel web + Modal async worker | Public no-login judge URL; job ID/status polling; no Redis/Celery |
| Reliability | Cached demo analysis + job status polling | Demo survives model latency or an external API failure |

Do not add a vector database, microservices, event bus, realtime subscriptions, social graph, custom pose model, or GPU requirement to the MVP.

## Why web beats React Native for this hackathon

- Judges can open one URL without TestFlight, an APK, or device-specific setup.
- The hero is post-attempt review, not live inference; native frame processors provide little advantage to that path.
- SVG over an HTML video is sufficient for a polished chess.com-style review.
- Web recording and upload are adequate, while a bundled sample guarantees a reproducible demo.
- Next.js can own both the UI and the OpenAI-facing server endpoints, leaving Python only for work that genuinely benefits from the CV ecosystem.
- The architecture can later reuse the FastAPI analysis contract from a React Native client.

## Runtime pipeline

### 1. Capture and normalize

The user records or uploads a fixed-camera 10–45 second bouldering clip. Prefer the mobile-native file/camera picker (`input` with `accept="video/*"` and `capture`) as the dependable path; use `getUserMedia`/`MediaRecorder` only as a progressive enhancement. The UI asks for:

- the whole climber and route to remain visible;
- a locked tripod, roughly perpendicular to the wall;
- no camera movement between the paired attempts;
- optional height and ape index;
- confirmation that the user has permission to analyze the video.

The backend normalizes orientation, resolution, and frame rate with FFmpeg to a constant-frame-rate 720p/30 FPS H.264 MP4 (`yuv420p`, `faststart`). Strip audio unless audio is explicitly required. Preserve timestamps from the normalized video so every conclusion can jump to an exact moment. Analyze and play the normalized copy, then delete the original after processing unless the user explicitly saves it.

### 2. Confirm the route

For the hackathon, show the first clear wall frame and let the user draw/confirm a polygon around each route hold and mark start/finish. Store each hold as:

```text
hold_id, polygon[], optional_center, role
```

An automatic detector may suggest hold regions later, but the user-confirmed map is the source of truth. This is faster and more reliable than training a detector and works on volumes, mixed colors, and unusual lighting. Enforce the same locked camera for both attempts. If framing differs, ask for four stable wall-anchor clicks and register the clips with a planar homography.

### 3. Extract pose

Run MediaPipe Pose Landmarker **Heavy** server-side in VIDEO mode with one pose and segmentation disabled. Store:

- timestamp;
- 2D normalized landmarks;
- visibility/presence confidence;
- derived limb segments;
- an overall usable-pose flag.

Use 2D image landmarks for overlays. Do not describe MediaPipe's world landmarks as calibrated wall depth or true 3D biomechanics.

Smooth only high-confidence tracks. A One Euro filter or Savitzky–Golay filter is sufficient. Keep raw landmarks so smoothing errors can be inspected. Run a bake-off on the actual hero clips; use ViTPose-L only as a fallback if MediaPipe has a catastrophic long tracking failure.

### 4. Derive observable events

Compute deterministic candidates:

- hand/foot area-of-interest intersection with confirmed hold polygons;
- likely contact start/end from overlap, low endpoint velocity, and temporal persistence;
- pauses;
- re-grips or repeated hand adjustments;
- foot slips or abrupt loss of foot proximity;
- projected hip/body-center path;
- joint angles in the image plane;
- angular and linear velocity;
- pose/occlusion confidence.

Every event must retain its source timestamps, landmark IDs, formula, and evidence quality. A roughly 0.5-second persistent overlap is a useful starting threshold, but retain shorter overlaps as candidates because fast bumps can be real contacts. Let the user confirm/correct ambiguous contacts and move boundaries. Use **High / Medium / Low evidence quality with visible reasons**, not an uncalibrated numeric confidence percentage.

### 5. BetaDiff alignment

When comparing two attempts on the same route:

1. represent each attempt as stable limb-to-hold contact states;
2. segment moves when the contact state changes and align matching events/phases first;
3. align motion only within a matched phase using normalized phase time or constrained dynamic time warping;
4. compare timing and derived features only inside matched phases;
5. surface the earliest meaningful difference that exceeds a declared threshold and has adequate pose confidence.

The AI does not decide the alignment. It explains deterministic aligned evidence.

### 6. Select evidence for GPT-5.6

Do not send the raw video; GPT-5.6 accepts images, not video. Select roughly 8–16 annotated frames around:

- matched move boundaries;
- the earliest divergence candidate;
- large swings, pauses, or lost contacts;
- the terminal fall;
- the corresponding successful/reference frames.

Send the frames with stable IDs plus compact JSON measurements. Use `gpt-5.6-terra` at low/medium reasoning while developing and evaluating. For the final quality-first Deep Review and recorded demo, use `gpt-5.6-sol` at medium reasoning. Ask for Structured Output matching a strict schema such as:

```text
summary
turning_point
  phase_id
  failed_frame_id
  reference_frame_id
  observation
  inference
  evidence_quality
  metric_ids[]
  alternative_explanations[]
move_reviews[]
next_attempt_cue
drill
limitations[]
```

Reject any response that references unknown frame, phase, hold, measurement, or timestamp IDs. Structured Outputs guarantees schema adherence, not factual truth. The UI must distinguish **observed**, **calculated**, and **inferred** information.

### 7. Render the Game Review

Render overlays from coordinates with SVG; do not burn them permanently into the video for the interactive experience. The player should support:

- synchronized failed/reference videos;
- play, pause, and frame stepping;
- skeleton/body-center/holds toggles;
- contact and move markers;
- a Control Trend with its contributing signals;
- “turning point” jump;
- evidence and confidence panel;
- one next-attempt cue.

Canvas is optional for performance. Skia is unnecessary on web and unnecessary for the asynchronous MVP.

## Specific feedback on the proposed stack

### React Native VisionCamera stack

`react-native-vision-camera`, worklets, fast TFLite, and Skia are credible components for a future native realtime client. They are not the safest hackathon foundation.

Current `react-native-fast-tflite` documentation has moved to Nitro Modules and describes compatibility details around VisionCamera versions; its public example targets VisionCamera v4 while the v5 integration is not presented as a normal public path. That does not make the stack bad, but it does make “canonical demo, therefore solved” too optimistic. Native camera permissions, frame format conversion, GPU delegates, orientation, preview coordinates, worklet compatibility, and two mobile platforms remain substantial integration work.

**Decision:** defer this entire stack until asynchronous analysis is working and submitted. If native development begins later, pin a tested compatibility matrix instead of independently choosing “latest” versions.

### MoveNet versus MediaPipe

MoveNet is a good model: Lightning favors latency and Thunder favors accuracy, with 17 landmarks. For climbing review, MediaPipe's 33-landmark output includes more detailed foot landmarks and is available in supported Web and Python task APIs.

**Decision:** use MediaPipe Heavy server-side. The climbing-specific CVPRW 2025 study *The Way Up* reported 83.5% overall hold-use accuracy and 91.9% foothold accuracy for MediaPipe Heavy, versus 75.3% overall and 76.8% feet for YOLOv8-pose X; ViTPose-L led overall at 86.6% but took roughly twice MediaPipe's processing time in that evaluation. MediaPipe's heel/toe landmarks make it the strongest default for this MVP. Benchmark on the actual clips because the same study observed occasional long failures under severe climbing occlusion. MoveNet Thunder remains a later benchmark, not the default.

### Hold detection and YOLO

Training the only custom model sounds impressive but is the wrong dependency for the hero experience. Public climbing-hold datasets vary in camera angle, label meaning, quality, and license. Detecting every plastic object is not equivalent to identifying the route, and HSV grouping breaks when:

- several routes reuse a color;
- lighting shifts colors;
- volumes belong to multiple routes;
- gyms use tags/tape rather than unique hold colors;
- holds have multiple colors or heavy chalk;
- the wall perspective changes apparent size and spacing.

Ultralytics also uses AGPL-3.0 by default and says proprietary or commercial use requires an enterprise license unless the larger application follows the AGPL obligations. This needs an intentional licensing decision, not an incidental dependency.

**Decision:** manual hold confirmation for MVP. If automatic proposals are added, keep confirmation mandatory and audit every dataset/model license. Do not train or deploy Ultralytics YOLO this week.

### FastAPI, OpenCV, FFmpeg, NumPy

This part of the sketch is sound. Add SciPy for signal filtering/alignment. Use FFmpeg as a system dependency rather than relying on OpenCV for all video decoding and metadata behavior.

**Decision:** retain this layer, but limit it to deterministic processing. It should produce evidence; GPT-5.6 should explain that evidence. Package it as one Modal image and invoke the deployed worker asynchronously; pass object keys and IDs, not video bytes. Do not add Redis, Celery, or a second queue.

### “Center of mass,” grading, and send probability

Do not call an average or weighted combination of 2D keypoints a measured center of mass. Call it a **projected body-center proxy**. Do not compute grade or send probability in the MVP. Both invite validation questions the system cannot answer.

**Decision:** ship Control Trend: an explainable visualization of observable signals such as corrective motion, pauses, lost foot contact, swing, and pose confidence. Never label it as a probability.

### Video storage: R2, not Supabase Storage

Supabase Storage is not the recommended video layer. Video creates storage and egress pressure quickly, and routing uploads through the application server adds another bottleneck.

**Decision:** use Cloudflare R2 Standard for media and Supabase only for small relational metadata if persistence is needed. R2 is S3-compatible, supports presigned URLs, currently includes 10 GB-month in its Standard free tier, and does not charge Internet egress. Use Standard rather than Infrequent Access for short-lived processing objects.

The upload path should be:

1. the browser requests a short-lived presigned `PUT` URL from the Next.js backend;
2. the browser uploads directly to a private R2 bucket;
3. the completion endpoint validates size/type with `HEAD`, creates the analysis job, and spawns the Modal worker;
4. the worker downloads/streams the object, processes it, and writes small derivatives back to R2;
5. the player receives short-lived read URLs;
6. an R2 lifecycle rule schedules source deletion after 24–48 hours and derived-object deletion after seven days;
7. only the explicitly consented demo pair is retained.

Do not proxy large video bodies through Vercel: Vercel Functions have a 4.5 MB request/response payload limit. Sign a UUID object key, exact content type, and approximately five-minute `PUT` URL; configure exact-origin CORS. Because R2 presigned POST policies are not available, enforce a client limit and verify the uploaded object before processing. Keep the bucket private and issue only 5–15 minute signed reads. Do not store video bytes in Postgres or retain both original and normalized video after processing unless the user explicitly asks to save the attempt.

Supabase authentication, Realtime, leaderboards, competition mode, and ghost racing remain scope traps. The judge demo should require no login. Store analyses as JSON and do not write every pose frame as relational rows.

### OpenAI model routing

This is incompatible with the hackathon strategy. The rules require GPT-5.6, and adding a second general-purpose model weakens the OpenAI story.

**Decision:** replace Claude with the GPT-5.6 family through the Responses API. Its runtime role must be substantive: compare multimodal evidence and return a grounded structured review.

- `gpt-5.6-terra`, low then medium reasoning: prompt development, routine iterations, and eval runs.
- `gpt-5.6-sol`, medium reasoning: final Deep Review and recorded demo, where quality matters more than saving cents.
- `gpt-5.6-luna`: do not add it merely to claim routing. It becomes useful later for high-volume clip-quality checks, short labels, or inexpensive follow-ups after evals show it is adequate.
- Avoid pro/max/high reasoning in the live demo unless measurements show a real quality gain and acceptable latency.

The product is low-volume during the hackathon, so Sol's quality is worth more than a tiny per-review saving. Terra remains the best development default.

### TTS and voice

`expo-speech` applies to the native path, not the recommended web stack. ElevenLabs adds another dependency without improving the core judging case.

**Decision:** make voice a stretch feature using `gpt-realtime-2.1` at low reasoning over WebRTC with a server-minted ephemeral client secret. Seed it with the validated review JSON and current discrete keyframe. A `jump_to_moment(frame_id)` tool can let spoken questions control the player. Realtime supports discrete image input but not continuous video, so do not market it as native live-camera understanding. Cut voice before cutting any hero-review work.

## Repository shape

```text
apps/
  web/                 Next.js product and server endpoints
services/
  cv/                  FastAPI, pose, events, alignment, evidence selection
packages/
  contracts/           generated/shared API and analysis schemas
  fixtures/            consented demo metadata and expected results
infra/
  cv.Dockerfile
docs/
  architecture.md
  model-card.md
  data-and-licenses.md
```

Avoid a monorepo orchestration tool unless the team already knows it. A normal workspace with two deployable projects is enough.

## Minimal data model

- `routes`: id, wall image, scale/calibration metadata, hold map.
- `attempts`: id, route id, video object key, body profile, capture metadata, processing status.
- `analyses`: attempt IDs, pipeline version, metric JSON, GPT response JSON, timestamps.
- `consents`: media ownership/permission and retention choice.

For BetaDiff, an analysis references two attempt IDs. Store pipeline/model/prompt versions so results remain reproducible.

## Failure handling required for the demo

- Bundle a fully consented failed/successful pair.
- Cache its processed landmarks, measurements, frames, and GPT response.
- Provide “Try the sample” before upload.
- If pose confidence is low, show “insufficient visibility” instead of inventing feedback.
- If OpenAI is unavailable, load the cached sample analysis and clearly label it.
- Limit upload duration and size.
- Delete judge/user uploads automatically after a short declared retention period.
- Provide an immediate Delete Attempt action that removes source, normalized clip, frames, pose/results, and the database row; lifecycle deletion is the safety net.
- Strip audio, perform no face recognition or identity inference, and warn users not to film bystanders/minors without permission.
- Test the hosted path from a clean browser and mobile network.

## Evaluation plan

Create 6–10 human-reviewed attempt pairs in OpenAI Datasets. Score:

- schema validity;
- every cited evidence ID exists;
- first divergence agrees with the coach/reviewer-labeled phase;
- abstains or lowers evidence quality when the relevant limb is occluded;
- no force, injury, diagnosis, true-3D, or causal-certainty claim;
- exactly one next-attempt cue;
- the cue is supported by the cited observations/calculations.

Log response ID, model, reasoning effort, prompt version, CV pipeline version, evidence hash, latency, and token usage. Do not adopt the Agents SDK solely for tracing a direct Responses call.

## Build order

1. Static review player driven by fixture JSON.
2. Dual-video BetaDiff player and synchronized timeline.
3. Manual hold-map editor.
4. FastAPI upload/job/result contract.
5. FFmpeg normalization and MediaPipe pose extraction.
6. Contacts, move boundaries, smoothing, and alignment.
7. Evidence frame generation.
8. GPT-5.6 Structured Output analysis with ID validation.
9. Cached sample and failure states.
10. Six-to-ten-pair eval set and comparison of Terra vs Sol.
11. Optional Realtime voice debrief.

Do not begin hold-model training, native frame processors, route generation, auth, social features, or realtime coaching until steps 1–9 work on the hosted judge URL.

## Sources checked

- [VisionCamera repository](https://github.com/mrousavy/react-native-vision-camera)
- [React Native Fast TFLite repository](https://github.com/mrousavy/react-native-fast-tflite)
- [MediaPipe Pose Landmarker for Web](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker/web_js)
- [The Way Up: climbing hold-use CV evaluation](https://openaccess.thecvf.com/content/CVPR2025W/CVSPORTS/papers/Maschek_The_Way_Up_A_Dataset_for_Hold_Usage_Detection_in_CVPRW_2025_paper.pdf)
- [MoveNet official tutorial](https://www.tensorflow.org/hub/tutorials/movenet)
- [Ultralytics licensing](https://www.ultralytics.com/license)
- [Roboflow Universe documentation](https://docs.roboflow.com/universe)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Cloudflare R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- [Modal deployed function invocation](https://modal.com/docs/guide/trigger-deployed-functions)
- [Vercel Functions limitations](https://vercel.com/docs/functions/limitations)
- [GPT-5.6 model guidance](https://developers.openai.com/api/docs/guides/latest-model)
- [GPT-5.6 Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol)
- [GPT-5.6 Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra)
- [GPT-Realtime 2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1)
- [OpenAI vision guide](https://developers.openai.com/api/docs/guides/images-vision)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [OpenAI WebRTC Realtime guide](https://developers.openai.com/api/docs/guides/realtime-webrtc)
