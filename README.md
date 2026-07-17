# Sendsei

Sendsei turns two fixed-camera bouldering clips—one failed attempt and one successful reference—into an evidence-grounded Game Review. The MVP identifies the first observable divergence, explains what changed without inventing hidden causes, and gives the climber one actionable cue.

## Current status

Phase 0 is underway. The frontend, shared contracts, and a complete manual sample are available without depending on the computer-vision pipeline.

- `apps/web`: public product shell and fixture-driven review
- `packages/contracts`: versioned TypeScript contracts and reference validation
- `packages/fixtures`: manual sample evidence and expected review
- `services/cv`: reserved for Gabo; intentionally untouched
- `infra`: reserved for Gabo; intentionally untouched

## Run locally

Requires Node.js 22.13 or newer.

```bash
npm install --prefix apps/web
npm run dev
```

Open the local address printed by the app. The sample review uses synthetic visual stages until the consented demo videos are added.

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

