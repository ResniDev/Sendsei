# Sendsei

Sendsei turns two fixed-camera bouldering clips—one failed attempt and one successful reference—into an evidence-grounded Game Review. The MVP identifies the first observable divergence, explains what changed without inventing hidden causes, and gives the climber one actionable cue.

## Current status

The phone-first analysis groundwork is active. Capture, local camera-quality checks, resilient hosted upload, durable job status, bundled 2D pose, shared candidate-hold clustering, synchronized real-video review playback, grounded review contracts, and deterministic CV groundwork are available without requiring a PC.

- `apps/web`: phone capture, D1/R2 ingestion, on-device motion/pose analysis, shared candidate-hold mapping, grounded review service, and synchronized review UI
- `packages/contracts`: versioned mobile job/evidence contracts and runtime validation
- `packages/fixtures`: manual sample evidence and expected review
- `services/cv`: server-side OpenCV media checks, deterministic frame sampling, and MediaPipe pose extraction groundwork with explicit abstention; it is not yet the hosted authoritative path
- `infra`: still reserved for deployment-specific worker and secret configuration

## Run locally

Requires Node.js 22.13 or newer.

```bash
npm install --prefix apps/web
npm run dev
```

Open the local address printed by the app. `/analyze` is the real phone capture flow. It keeps clips on-device until analysis starts, samples compact motion/pose evidence locally, and uploads both clips to hosted storage. `/review` without a job uses the manual fixture; completed jobs render their stored videos and only measured phone evidence. Candidate zones are not confirmed wall holds or contacts.

## Validate

```bash
npm test
npm run lint
```

## Product guardrails

- Observations, calculations, and inferences stay visibly separate.
- Reviews may reference only IDs present in `cv_evidence.json`.
- The MVP does not claim injury risk, strength, 3D movement, definitive causality, grade, or send probability.
- Low-quality or occluded evidence causes the product to qualify or abstain.

See [BUILD_PLAN_YOU_GABO.md](BUILD_PLAN_YOU_GABO.md) for ownership and [docs/STATUS.md](docs/STATUS.md) for the active handoff checklist.
