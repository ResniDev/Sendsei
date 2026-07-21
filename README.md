# Sendsei

Sendsei turns two fixed-camera bouldering clips—one failed attempt and one successful reference—into an evidence-grounded Game Review. The MVP identifies the first observable divergence, explains what changed without inventing hidden causes, and gives the climber one actionable cue.

## Current status

The phone-first analysis flow now includes capture, direct-upload handoff, durable job status, shared contracts, the deterministic CV pipeline, grounded review generation, a real-video review timeline, and a baked demo that remains available when hosted services are offline.

- `apps/web`: phone capture, analysis facade, grounded review service, and review UI
- `packages/contracts`: versioned mobile job/evidence contracts and runtime validation
- `packages/fixtures`: manual sample evidence and expected review
- `services/cv`: deterministic pose/contact analysis, evidence assembly, review-reel rendering, and worker endpoints
- `infra`: deployment scaffolding for Modal, R2, and Supabase; code-complete but not yet deployed

## Run locally

Requires Node.js 22.13 or newer.

```bash
npm install --prefix apps/web
npm run dev
```

Open the local address printed by the app. `/analyze` is the real phone capture flow. It keeps clips on-device until the configured worker returns direct-upload targets. `/review` serves the baked demo with its shipped clips and evidence frames, while completed live jobs stream their media through the analysis proxy.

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
