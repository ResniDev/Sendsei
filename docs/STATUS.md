# Sendsei build status

Updated: 2026-07-20

## Done

- [x] Initialize the root repository on `main`.
- [x] Create the web product structure.
- [x] Freeze the manual `cv_evidence.json` and `review.json` fixture at `0.1.0`.
- [x] Add contract-level reference validation.
- [x] Create the Home, Upload, and Review product surfaces.
- [x] Build a phone-first capture flow with rear-camera and library selection.
- [x] Validate type, size, duration, resolution, and duplicate clips on-device.
- [x] Define the direct-upload and durable analysis-job contract.
- [x] Add the provider-neutral web-to-worker facade and status recovery UI.
- [x] Add the GPT-5.6 Structured Output review service with ID validation.
- [x] Load validated real job results in the Review UI.
- [x] Connect the worker end to end (`ANALYSIS_PIPELINE_URL` → local FastAPI worker).
- [x] Derive hold polygons automatically, so the pipeline works on new footage.
- [x] Replace the synthetic SVG stage with real video, hold overlay and pose.
- [x] Build the interactive timeline separating pipeline measurement from reviewer inference.
- [x] Surface ranked key moments with their evidence frames.
- [x] Ship a baked static demo at `/review` that needs no worker, storage or model.

## Open

- [ ] **Configure the server-side OpenAI API key and run the first real evidence review.**
      Until then every job either fails with `review_failed` or, with
      `REVIEW_REQUIRED=0`, succeeds carrying `[UNREVIEWED]` placeholder coaching.
- [ ] **Record consented demo clips** and re-bake the hosted demo from them
      (`services/cv/scripts/bake_demo.py`). The current bake uses development
      footage and must not ship as the public demo.
- [ ] Deploy to Vercel and confirm the hosted `/review` path from a clean browser
      and a mobile network.
- [ ] Submission artifacts: Devpost draft, public YouTube demo under three
      minutes, `/feedback` Codex Session ID, README section on Codex
      collaboration and key human decisions, third-party license notices.
- [ ] Scope and run an eval pass over the clip pairs that exist.

## Deliberate limitations, not omissions

- `divergence_candidates` is always `[]`. The CV pipeline does not compare the
  two attempts; the grounded reviewer identifies the divergence from both
  attempts' phases, flags and metrics, and makes no causal claim.
- Holds are derived from where limbs came to rest, not detected. A hold nobody
  touched does not exist, and a rest on a volume is indistinguishable from a
  hold. Stated in every evidence document.
- Phase IDs are per attempt, so `P3` in one clip is not the same move as `P3` in
  the other. Phase-locked playback matches by ID and is only meaningful when the
  attempts follow the same sequence.
- Nothing in `infra/` (Modal, R2, Supabase) is deployed. The local worker plus
  the baked demo cover the judging path.

The legacy `services/cv/worker/app.py` server is comparison-only and implements the older request surface. It remains useful for fixtures and review-reel development, but it is not a production `ANALYSIS_PIPELINE_URL`.

## Waiting on shared decisions

- Sign-off on the demo pivot (`GABO_PLAN.md:36`).
- Final consented clip pair and explicit permission.
- Joint approval of contract version `0.1.0`.
- Hold-map confirmation, including which hold is `finish`.
- Final safety and limitation wording.

## Integration contract

Pipeline output replaces the sample evidence document as long as it conforms to
`packages/contracts/schemas/cv-evidence.schema.json`. The frontend rejects
reviews citing unknown frame, phase, hold, or metric IDs, and the Python mirror
in `services/cv/contracts.py` now forbids unknown fields so the two cannot drift
apart silently.

Operational detail lives in `RUNBOOK.md`.
