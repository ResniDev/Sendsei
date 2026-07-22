# Sendsei

Sendsei turns a fixed-camera bouldering attempt—and optionally a successful reference—into an evidence-grounded Game Review. It identifies the earliest defensible key moment or divergence, explains what changed without inventing hidden causes, and gives the climber one actionable cue.

## Screenshots

![Sendsei — see the move that changed the send](docs/screenshots/landing-desktop.png)

Every attempt becomes a **Live CV Review**: an evidence-grounded engine walks the move phase by phase, citing only measurements the pipeline actually produced.

![Live CV Review — analysis engine](docs/screenshots/review-analysis.png)

It ends where coaching should — one priority moment and one actionable cue, with the observed evidence and the inference kept visibly separate.

![Priority moment and one cue](docs/screenshots/review-coaching.png)

Phone-first, from capture to review:

<p>
  <img src="docs/screenshots/landing-mobile.png" width="45%" alt="Landing on mobile">
  <img src="docs/screenshots/review-mobile.png" width="45%" alt="Live CV Review on mobile">
</p>

## Current status

The phone-first analysis groundwork is active. Capture, adaptive live 2D camera/body checks, on-device color-locked route confirmation, resilient hosted upload, durable job status, bundled 2D pose, confirmed-hold contact matching, plausible beta graphs, synchronized real-video review playback, and grounded review contracts are available without requiring a PC.

- `apps/web`: phone capture, D1/R2 ingestion, on-device motion/pose/color analysis, confirmed route mapping, deterministic beta graph generation, grounded review service, and synchronized review UI
- `packages/contracts`: versioned mobile job/evidence contracts and runtime validation
- `packages/fixtures`: manual sample evidence and expected review
- `services/cv`: Gabo's deterministic CV pipeline for server-side media normalization, MediaPipe pose extraction, contact/phase evidence, scoring proxies, and evidence-frame selection; production orchestration lives in `infra/modal_app.py`
- `infra`: production Modal/R2 orchestration, private worker API, upload authorization, and secret configuration

## Run locally

Requires Node.js 22.13 or newer.

```bash
npm install --prefix apps/web
npm run dev
```

Open the local address printed by the app. `/analyze` is the real phone capture flow. Its optional camera check tracks projected 2D pose at an adaptive 3–9 fps, and it keeps clips on-device until analysis starts. Route frames and OKLab distance planes are cached, the pose runtime stays warm between clips, and compact motion/pose evidence is sampled locally before upload. `/review` without a job uses the manual fixture; completed jobs render private stored video plus authoritative server evidence. Candidate zones are not confirmed wall holds or contacts.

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

## License

Sendsei is open-source software available under the [MIT License](LICENSE).
