# Sendsei

Sendsei turns two fixed-camera bouldering clips—one failed attempt and one successful reference—into an evidence-grounded Game Review. The MVP identifies the first observable divergence, explains what changed without inventing hidden causes, and gives the climber one actionable cue.

## Current status

The phone-first analysis groundwork is active. Capture, adaptive live 2D camera/body checks, on-device color-locked route confirmation, resilient hosted upload, durable job status, bundled 2D pose, confirmed-hold contact matching, plausible beta graphs, synchronized real-video review playback, and grounded review contracts are available without requiring a PC.

- `apps/web`: phone capture, D1/R2 ingestion, on-device motion/pose/color analysis, confirmed route mapping, deterministic beta graph generation, grounded review service, and synchronized review UI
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

Open the local address printed by the app. `/analyze` is the real phone capture flow. Its optional camera check tracks projected 2D pose at an adaptive 3–9 fps, and it keeps clips on-device until analysis starts. Route frames and OKLab distance planes are cached, the pose runtime stays warm between clips, and compact motion/pose evidence is sampled locally before upload. `/review` without a job uses the manual fixture; completed jobs render their stored videos and only measured phone evidence. Candidate zones are not confirmed wall holds or contacts.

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
