# Sendsei

Sendsei turns two fixed-camera bouldering clips—one failed attempt and one successful reference—into an evidence-grounded Game Review. The MVP identifies the first observable divergence, explains what changed without inventing hidden causes, and gives the climber one actionable cue.

## Current status

The phone-first analysis groundwork is active. Capture, local camera-quality checks, resilient direct-upload handoff, durable job status, shared contracts, synchronized real-video review playback, grounded OpenAI review generation, and deterministic CV groundwork are available without requiring a PC.

- `apps/web`: phone capture, D1/R2 ingestion groundwork, analysis facade, grounded review service, and synchronized review UI
- `packages/contracts`: versioned mobile job/evidence contracts and runtime validation
- `packages/fixtures`: manual sample evidence and expected review
- `services/cv`: authoritative OpenCV media checks, deterministic frame sampling, and MediaPipe pose extraction with explicit abstention
- `infra`: still reserved for deployment-specific worker and secret configuration

## Run locally

Requires Node.js 22.13 or newer.

```bash
npm install --prefix apps/web
npm run dev
```

Open the local address printed by the app. `/analyze` is the real phone capture flow. It keeps clips on-device until the configured worker returns direct-upload targets. `/review` uses the manual fixture, while completed jobs render their actual signed video sources and only the landmarks supplied by the CV worker.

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
