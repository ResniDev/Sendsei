# Sendsei — OpenAI Build Week investigation and build strategy

**Status:** decision document for the July 21, 2026 submission  
**Recommended track:** Apps for Your Life  
**Recommended product:** a mobile-first web app for post-attempt bouldering review  
**Core promise:** *Upload one attempt. Find the move where the climb actually began to fail. Get one concrete drill for the next attempt.*

## Executive decision

Keep the soul of “chess.com for climbing,” but make **Game Review**, not “all of chess.com,” the product.

The hackathon MVP should accept a short, fixed-camera bouldering video and return an interactive timeline with:

1. a pose/skeleton overlay;
2. detected or user-confirmed hand/foot contacts and move boundaries;
3. an explainable **control trend** across moves;
4. one evidence-linked “turning point” where the failed attempt started to deteriorate;
5. a short GPT-5.6 coaching review and a next-attempt drill;
6. an optional voice debrief.

Build it as a responsive web app/PWA. This is easier for judges to open and test than a native app, still works from a phone camera, and can be shown cleanly in a browser during the demo.

Do not try to ship route generation, live camera coaching, injury prediction, competition judging, gym analytics, a social network, and personalized training in the same week. Those are roadmap branches.

## What was right in the original context

- **Bouldering first** is correct: short attempts, no rope/quickdraw occlusion, a more stable frame, and a clear start/end.
- **Post-attempt review is the best hero**: it is visual, understandable in seconds, emotionally tied to a real failure, and directly supports the chess metaphor.
- **Arbitrary walls matter long term**: standardized boards are a useful test environment but not the whole market.
- **User correction is a product feature, not a failure**: a fast “confirm these holds/contacts” step is more credible than pretending vision is perfect.
- **No force claim and estimated grade only** are scientifically responsible constraints.
- **Body-aware beta is valuable**: height, reach, ape index, mobility, and technique change viable sequences.

## What must be corrected or softened

| Original claim | Decision | Why |
|---|---|---|
| “Nobody has packaged this” | **Remove.** | AI climbing analysis, pose overlays, route creation, training, and virtual-beta concepts already exist in products and research. The precise turning-point review may still differentiate, but it must be presented as a specific product thesis, not an unverified market absolute. |
| “Live send-probability bar” | **Rename for MVP to Control Trend or Position Quality.** | A probability needs labeled outcome data and calibration. A handcrafted score can look impressive but must not be presented as a statistically valid chance of sending. |
| “The fall was already inevitable” | **Replace with “earliest evidence-linked deterioration.”** | A single 2D recording cannot establish inevitability or causation. Show the observed evidence and confidence. |
| Injury prediction | **Do not build or claim.** | One monocular video is not a diagnostic instrument. At most identify observable movement patterns and say the system does not diagnose injuries. |
| Full biomechanics | **Call it movement analysis.** | 2D joint angles, tempo, hip trajectory, pauses, and contact estimates are useful. True 3D center of mass, wall distance, loading, grip force, and joint stress are not reliably known from one arbitrary camera. |
| Center of mass is the “master metric” | **Soften.** | A projected body-center proxy is useful but depends on camera angle and pose quality; it does not capture wall-normal forces or hold quality. |
| YOLO training for arbitrary walls | **Defer custom training.** | Data collection, labeling, and generalization across gyms are too large for the remaining hackathon window. Use manual/tap correction and optionally a generic segmentation/detection assist. |
| Route generation as the opener | **Make it a stretch feature.** | A visually plausible route is not necessarily climbable or safe. Review is both more defensible and more clearly useful. |
| Real-time visual coaching | **Roadmap or controlled prototype.** | OpenAI Realtime accepts image frames but not a continuous video modality; camera coaching requires sampling frames or sending derived pose facts, and latency plus distraction create safety concerns. |
| Accessibility closer | **Only claim after testing with affected climbers.** | It is promising, but an unvalidated safety-critical narration mode should not be used as emotional decoration. |

## Product wedge

### The job to be done

“I fell, but I do not know what to change on my next attempt.”

Logging apps answer *what did I climb?* Pose tools answer *what did my body trace look like?* Sendsei should answer *what is the first useful thing I should change next?* and link that recommendation to a visible moment in the attempt.

### The signature interaction

The climber scrubs a move-by-move timeline. Each move has one of four labels:

- **Stable** — controlled movement with a credible base;
- **Costly** — unnecessary pause, re-grip, swing, or correction;
- **Turning point** — earliest high-confidence deterioration linked to later failure;
- **Fall** — terminal loss of contact, not automatically the root cause.

Clicking a label jumps to the relevant frames and displays:

- what the camera/pose layer observed;
- what is inferred rather than measured;
- confidence;
- one alternative cue or drill.

This is closer to chess.com’s review experience than a decorative probability bar because the score is inspectable and each conclusion links to evidence.

## MVP scope

### Must ship

- Mobile-first web upload/recording flow for a 10–45 second bouldering attempt.
- A controlled filming guide: entire wall and climber visible, fixed camera, minimal occlusion.
- Browser or server-side pose extraction with confidence per keypoint.
- A lightweight confirmation step for route holds and/or important contacts.
- Move segmentation from contact changes plus a manual correction fallback.
- A compact storyboard of representative annotated frames and derived measurements.
- GPT-5.6 structured review output: move labels, turning point, evidence, uncertainty, next cue, and drill.
- Review player with overlay and synchronized timeline.
- One bundled demo video plus a reliable hosted demo path for judges.
- Clear limitations and privacy behavior.

### Stretch only

- Realtime voice **debrief** after analysis.
- A “coach me on the next attempt” mode that speaks at most one or two preplanned cues, not continuous advice.
- Wall-photo route authoring where GPT-5.6 selects only from user-confirmed hold IDs and the UI draws an SVG overlay on the real photo.
- Body profile fields (height, ape index) used as context, explicitly marked as early personalization.

### Pitch-only roadmap

- Learned and calibrated send probability.
- Personalized beta from a substantial attempt library.
- 3D/multiview biomechanics.
- Gym/route-setter analytics.
- Competition review assistance.
- Injury/load monitoring.
- Accessibility mode after co-design and field testing.

## Recommended OpenAI architecture

### Analysis path

1. The web client records or uploads a video.
2. A pose pipeline extracts landmarks and confidence locally or on the server.
3. The system chooses roughly 8–16 keyframes around contact changes, pauses, swings, and the fall.
4. It renders annotations onto those frames and computes simple deterministic measurements: projected hip path, elbow/knee angles, velocity, pauses, re-grips/contact changes, and pose confidence.
5. Send the storyboard, measurements, route/contact map, climber context, and strict output schema through the **Responses API**. Use GPT-5.6 Terra for development/evals and GPT-5.6 Sol at medium reasoning for the final quality-first Deep Review/demo.
6. GPT-5.6 returns a structured review. The server validates it and rejects claims that are not tied to supplied frame IDs or measurements.
7. The UI displays the review against the original video.

Why the split: official guidance positions `gpt-5.6-terra` as the balance of intelligence and cost and `gpt-5.6-sol` as frontier capability. During a low-volume hackathon demo, the final review's quality matters more than saving a few cents, while Terra is ideal for repeated development/eval calls. Both support image input and structured outputs. Do not send the raw video as if the model natively understands video: GPT-5.6 accepts images, not video.

### Voice path

Use `gpt-realtime-2.1` over WebRTC for an optional conversational debrief. The recommended browser setup is the TypeScript Agents SDK (`RealtimeAgent` + `RealtimeSession`) with a short-lived client secret minted by the backend; never expose the normal API key in the browser. The model can receive audio and discrete image inputs and produce audio, but its model page lists no video support. A visual “live” coach therefore needs periodic still frames or compact pose/contact events produced by your own pipeline. Call this **live voice with periodic visual snapshots**, not native live-video understanding. For the hackathon, a post-analysis voice conversation is substantially more reliable and safer.

### Image generation

Do **not** use image generation to redraw the wall or invent a route; generated holds can drift or hallucinate. If the team needs an image-model integration, use GPT Image 2 only for a clearly labeled explanatory illustration or stylized body-position card. The real route overlay should be deterministic SVG/canvas on the original photo.

### Suggested implementation stack

- **Frontend:** Next.js + TypeScript + responsive PWA UI.
- **Video/player:** browser media capture, HTML video, canvas/SVG overlays.
- **Pose:** MediaPipe Pose Landmarker or another licensed pose model; record the exact license and attribution.
- **Backend:** Next.js server routes or a small Python service only if video processing requires it.
- **Data:** local files/in-memory for the demo or a minimal Postgres/object-storage setup; avoid spending the week on accounts/social graphs.
- **OpenAI:** official SDK, Responses API; Terra for iteration/evals, Sol medium for final Deep Review, strict Structured Output; Realtime only as a stretch.
- **Testing:** golden demo videos, mocked model responses for UI work, schema tests, and at least one unseen attempt before recording the submission.

## Control trend: an honest replacement for fake probability

The graph can combine normalized, observable proxies such as:

- pose confidence;
- number/duration of corrective movements or re-grips;
- projected hip movement relative to the support polygon;
- large uncontrolled angular velocity or swing;
- pauses and tempo change;
- loss of a foot contact;
- distance remaining to the next confirmed hold.

Label it as an **explainable heuristic**, show which signals changed, and never translate it to “72% chance of sending” without evaluation data. This makes the visual defensible and gives judges something technical to inspect.

## Competitive landscape and honest differentiation

The space is not empty:

- Cima offers uploaded bouldering-video pose tracking, movement scores, and frame-level coaching reports.
- Bouldering AI/Titans Grip offers a form score, frame-level mistake detection, drills, and a chat coach.
- ClimbAI markets bouldering-video analysis personalized to body type.
- Climbah markets video analysis, plans, injury-aware programming, and voice workout cues.
- Dynalytix uses browser-local MediaPipe for climbing metrics such as joint angles, speed, and velocity.
- BetterClimber and AscentAI use body tracking, pose/center-of-mass-style overlays, movement metrics, and scoring/feedback.
- SprayCoach adds movement tracking to spray-wall creation and logging.
- Bolda, Stōkt, Crux, and other wall tools already cover hold detection/mapping and route creation.
- SABR has demonstrated body-personalized virtual beta/avatar concepts.
- KAYA, Griptonite, TopLogger, and related gym platforms already cover route databases, analytics, competitions, and large beta libraries.
- Academic work covers video-based virtual mentors, pose estimation, climbing hold-use datasets, and MoonBoard route generation.
- Commercial board/logging ecosystems and route-projection tools already cover discovery, route databases, and highlighted holds.

Therefore the defensible near-term differentiation is not “AI + climbing.” It is:

> **An evidence-linked causal review of a failed attempt: the first actionable turning point, not merely the final fall or a page of pose statistics.**

That claim should be tested with climbers. It is a product hypothesis, not yet a proven moat.

## Novel directions worth preserving

### 1. Beta tree / “opening book”

Represent a problem as a tree of observed sequences. Filter by approximate height/reach and show where climbers branch into different beta. This is more grounded than asking an image model to invent a perfect body animation.

### 2. Counterfactual review

At the turning point, compare the failed attempt with the climber’s later send or with a consented reference attempt: “On the send, your right foot moved before the hand commitment.” This can become a powerful, measurable version of “what should I have done?”

### 3. Route-setter inclusivity audit

For a confirmed hold graph, estimate reach envelopes for different body dimensions and flag likely bottlenecks for human review. Never declare a route accessible from geometry alone; use it to prioritize setter testing.

### 4. Competition review assistant, not automated VAR

Synchronize camera angles, jump to suspected contact moments, identify occlusion, and show evidence with confidence. Keep the official decision with judges and encode the event’s actual rules. This is a future **Work & Productivity** product, not the current consumer submission.

### 5. Drill adherence

Instead of generic coaching, let a climber choose “quiet feet,” “straight arms,” or “no re-grips” before an attempt and score only that observable drill. This is narrow, verifiable, and may be more useful than pretending to solve all biomechanics.

## Track recommendation

Submit to **Apps for Your Life**. It explicitly includes consumer health/everyday-life apps, and the primary user is an individual climber. “Education” is weaker unless the product is reframed around a formal learner/coach curriculum. “Work & Productivity” fits only a route-setter or competition-official product. “Developer Tools” does not fit.

Do not distort the product to chase a less crowded category. Category fit and a coherent product matter more.

## Judging strategy

The rules list four equally weighted criteria (25% each) in this order: Technological Implementation, Design, Potential Impact, and Quality of the Idea. The tie-break starts with the first criterion. Optimize the submission accordingly:

- **Technological implementation:** show the actual pose-to-storyboard-to-GPT-5.6 pipeline, schema validation, evidence grounding, and Codex collaboration trail.
- **Design:** provide a hosted, coherent end-to-end flow and a bundled sample. Avoid a notebook or disconnected dashboards.
- **Impact:** demonstrate the very specific post-fall uncertainty with 2–3 real climber reactions if possible.
- **Idea quality:** emphasize “turning-point review” and honest uncertainty rather than claiming AI climbing itself is new.

## Three-minute demo arc

**0:00–0:15 — Hook**  
Show the fall, freeze on it, then rewind two moves: “The fall happened here. The mistake began here.”

**0:15–0:40 — Input**  
Open the mobile web app, choose the demo attempt, and confirm the route/contacts.

**0:40–1:35 — Hero review**  
Play the synchronized overlay and control trend. Click the turning point. Show observation, inference, confidence, and the one recommended correction.

**1:35–2:05 — Next attempt**  
Show a second clip or a counterfactual frame where the cue is applied. A real before/after is stronger than five extra features.

**2:05–2:30 — OpenAI/Codex implementation**  
Show one clean architecture view: pose facts + annotated frames → GPT-5.6 structured review → evidence-linked UI. Briefly show how Codex materially built and tested it.

**2:30–2:50 — Optional voice debrief**  
Ask one natural-language question about the turning point and receive a concise spoken answer.

**2:50–2:59 — Close**  
“Sendsei is Game Review for climbing: every fall becomes the next useful attempt.”

## Rules and deadline checklist

Based on the supplied official rules:

- Register and submit by **July 21, 2026 at 5:00 PM Pacific**. In Bolivia (America/La_Paz), that is **8:00 PM on July 21**.
- The $100 credit request deadline is **July 17 at 12:00 PM Pacific**, or **3:00 PM in Bolivia**, while supplies last and subject to approval.
- The project must use **Codex and GPT-5.6** and fit one track.
- New projects must be created during the submission period; pre-existing work must be meaningfully extended during it and clearly separated with dated evidence.
- Submit a text description and a public YouTube demo **under three minutes**, with audio, showing what was built and how Codex and GPT-5.6 were used.
- Supply a public repository with appropriate licensing, or share a private one with both judging addresses listed in the rules.
- The README must explain Codex collaboration, key human decisions, and how GPT-5.6/Codex contributed.
- Provide the `/feedback` Codex Session ID for the main project thread.
- Make the project consistently runnable as depicted and provide judges access without special hardware, payment, or undisclosed credentials.
- Confirm licenses/authorization for every third-party model, dataset, video, SDK, logo, person, gym recording, and music track.
- Avoid diagnosis, injury prediction, or tailored medical advice. Use non-diagnostic movement observations and recommend a qualified coach/clinician where appropriate.
- Keep a backup of the final video, repository access, hosted demo, submission text, and timestamped evidence.

The current Devpost schedule page reportedly conflicts with the supplied rules on the judging end date/time. Section 12 says the Official Rules prevail, so rely on the rules: judging ends August 5 at 5:00 PM Pacific, unless Devpost formally amends the rules.

## Immediate build order

1. Register, request credits before the deadline, create the repository, and start a submission shell now.
2. Obtain explicit permission for one or two climbing videos and one reference wall.
3. Build the review UI against a hand-authored JSON fixture so the full experience exists first.
4. Add pose extraction and an annotated-frame storyboard.
5. Add GPT-5.6 structured analysis with strict evidence IDs and uncertainty rules.
6. Connect the result to the player and tune only on the demo plus at least one holdout clip.
7. Add a deterministic fallback/cached demo response so judging does not depend on a live model call.
8. Record the demo before the final day, then spend the remaining time on reliability, README, licensing, and submission copy.

## Go/no-go acceptance test

The MVP is ready when a judge can open one URL and, without an account:

- analyze or load a real attempt;
- see the review tied to frames and measurements;
- understand the turning point in under 30 seconds;
- see at least one honest uncertainty state;
- verify that GPT-5.6 does meaningful reasoning beyond copy generation;
- reproduce the demo path consistently.

If that is not reliable, cut voice, route generation, accounts, personalization, and all B2B screens.

## Sources

### Hackathon

- [OpenAI Build Week on Devpost](https://openai.devpost.com/)
- [Official Rules](https://openai.devpost.com/rules)
- [FAQ](https://openai.devpost.com/details/faqs)
- [Dates page](https://openai.devpost.com/details/dates) (the Official Rules control if this differs)
- [Supported countries](https://developers.openai.com/api/docs/supported-countries)
- [OpenAI Usage Policies](https://openai.com/policies/usage-policies/)

### OpenAI

- [OpenAI model selection and model catalog](https://developers.openai.com/api/docs/models)
- [GPT-5.6 Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra)
- [GPT-Realtime 2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1)
- [Voice agents](https://developers.openai.com/api/docs/guides/voice-agents)
- [Realtime with WebRTC](https://developers.openai.com/api/docs/guides/realtime-webrtc)
- [Realtime conversations and discrete image input](https://developers.openai.com/api/docs/guides/realtime-conversations)
- [Vision and image-input limitations](https://developers.openai.com/api/docs/guides/images-vision)
- [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [GPT Image 2](https://developers.openai.com/api/docs/models/gpt-image-2)

### Prior art and research

- [BetterClimber](https://betterclimber.app/)
- [Bolda](https://bolda.app/)
- [Cima](https://getcima.app/)
- [Bouldering AI / Titans Grip](https://www.titans-grip.com/bouldering/)
- [ClimbAI](https://www.climbai.app/)
- [Climbah](https://climbah.com/)
- [Dynalytix](https://www.dynalytics.org/)
- [SprayCoach](https://spraycoach.com/)
- [KAYA for gyms](https://kayaclimb.com/forgyms)
- [Griptonite](https://griptonite.io/)
- [Stōkt](https://www.getstokt.com/)
- [Crux documentation](https://docs.cruxapp.ca/)
- [Computer Vision Based Indoor Rock Climbing Analysis](https://kastner.ucsd.edu/ryan/wp-content/uploads/sites/5/2022/06/admin/rock-climbing-coach.pdf)
- [Climbing with Virtual Mentor by Means of Video-Based Motion Analysis](https://www.scitepress.org/Papers/2023/119593/119593.pdf)
- [Recurrent Neural Network for MoonBoard Climbing Route Classification and Generation](https://arxiv.org/abs/2102.01788)
- [The Way Up: A Dataset for Hold Usage Detection in Sport Climbing](https://arxiv.org/abs/2505.12854)
- [augKlimb: Interactive Data-Led Augmentation of Bouldering Training](https://arxiv.org/abs/2001.07944)
- [CIMI4D multimodal climbing dataset](https://arxiv.org/abs/2303.17948)
- [OpenCapBench pose-to-biomechanics limitations](https://arxiv.org/abs/2406.09788)
- [Generalizing Sports Feedback Generation: climbing case study](https://arxiv.org/abs/2602.08996)

## Naming note

Keep **Sendsei** for the hackathon unless a quick trademark/domain check reveals a conflict. “Onsight” is a generic, heavily used climbing term and is harder to own. The descriptor should do the explanatory work: **Sendsei — Game Review for Climbing**.
