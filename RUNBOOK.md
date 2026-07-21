# Sendsei — run the demo

Two clips in, an evidence-grounded review out. Everything below runs locally;
nothing in `infra/` (Modal, R2, Supabase) is deployed or needed.

## Prerequisites

- Python **≤3.12** with `services/cv/.venv` populated (`pip install -r services/cv/requirements.txt`) — MediaPipe has no 3.13 wheels
- `ffmpeg` and `ffprobe` on PATH
- Pose model: `cd services/cv && .venv/Scripts/python.exe spike/download_model.py`
- Node ≥22.13
- `cloudflared` (only for a phone demo)

## 1. Clips

Two attempts trimmed from **one fixed-camera source**. They must share a wall
and a camera angle: the hold map is derived once and applied to both.

```bash
yt-dlp -f "bv*[ext=mp4]" -o source.mp4 "<youtube-url>"
ffmpeg -y -ss 00:00:12 -to 00:00:38 -i source.mp4 -c:v libx264 -crf 18 -an failed.mp4
ffmpeg -y -ss 00:01:04 -to 00:01:31 -i source.mp4 -c:v libx264 -crf 18 -an reference.mp4
```

Re-encode; do not `-c copy`. A stream copy starts on a non-keyframe, and the
first second of landmarks is then garbage — which poisons the dwell clusters
that the hold map is derived from.

Limits enforced by the client: 2–45 s, ≤100 MB, ≥720p preferred.

## 2. Worker

```powershell
cd services\cv
$env:REVIEW_URL="http://127.0.0.1:3000/api/reviews"
$env:WORKER_PUBLIC_URL="http://127.0.0.1:8787"
.venv\Scripts\python.exe -m uvicorn worker.app:app --port 8787
```

If port 8787 is already taken, an older worker is still running — stop it, or
it will serve stale code.

## 3. Web

`apps/web/.env.local`:

```
ANALYSIS_PIPELINE_URL=http://127.0.0.1:8787
OPENAI_API_KEY=sk-...
OPENAI_REVIEW_MODEL=gpt-5.6-terra
```

```bash
npm --prefix apps/web run dev
```

Use **`http://localhost:3000`**, not `127.0.0.1:3000`. Next blocks cross-origin
dev resources from a bare IP, and the client bundle silently fails to hydrate —
the review page then sits on "Validating evidence…" forever.

## 4. Run it

`/analyze` → pick both clips → `/analyze/status` → `/review?job_id=…`.

Expect 1–3 minutes: normalize, pose (both clips), derive holds, segment, review.

## The hosted demo (what judges open)

`/review` with no `job_id` serves a **baked demo**: a cached run of the real
pipeline, shipped as static files. It needs no worker, no storage and no model
call, so the judging path cannot be broken by an outage on the day.

Verified: loading it issues **zero requests to any other host and zero API
calls** — the two clips and every evidence frame come from `/demo/`.

Re-bake it whenever the demo clips change:

```bash
# 1. Run a job to completion (see above), note its id
# 2. Freeze it
cd services/cv
.venv/Scripts/python.exe scripts/bake_demo.py --job job-YYYYMMDDHHMMSS-xxxxxx
```

That writes `apps/web/public/demo/` (videos re-encoded ~540 KB each, frames as
WebP) and `packages/fixtures/demo/*.json` with URLs rewritten to `/demo/...`.
Total ~4.7 MB, committed deliberately — `.gitignore` carries an exception for
this directory.

The script warns if `review_status.source` is not `"openai"`, because baking a
stubbed review would publish placeholder coaching text as if it were a review.
**Bake only after the OpenAI key is working**, or the hosted demo will carry
`[UNREVIEWED]` placeholders.

Guarded by `apps/web/tests/baked-demo.test.mjs`, which fails if the demo
references media that is not shipped, has no key moments or flags, or stops
disclosing that it is a cached run.

> **Only bake consented footage.** Committing to `public/demo/` publishes the
> clip in a public repository. This is the one place raw video enters git.

## Phone demo (tunnel)

Start the tunnel **first** — the hostname has to be baked into the worker's env
before any job runs.

```powershell
cloudflared tunnel --url http://127.0.0.1:8787   # note https://<random>.trycloudflare.com
$env:WORKER_PUBLIC_URL="https://<random>.trycloudflare.com"
```

Then set `ANALYSIS_PIPELINE_URL` to the same URL and restart `npm run dev`.

Do not restart the tunnel mid-job. The hostname is written into each evidence
document at analysis time; a restart leaves half a job pointing at a dead host.
(The review screen proxies media through `/api/analysis/jobs/…/media/…`, so
already-finished jobs survive a restart — but in-flight ones do not.)

## Verifying a run

| Check | Where |
|---|---|
| Reviewer actually ran | `result.json` → `review_status.source == "openai"`. `"stub"` means read `review_status.error`. |
| Hold map is sane | `out/jobs/<id>/work/holds.derived.json` — expect ~6–12 holds, exactly one `start`, one `finish` |
| Hold map matches the wall | `out/jobs/<id>/evidence/frames/R-*.png` — polygons are drawn onto real frames |
| Model saw both clips | The review cites at least one `R-*` frame, not only `F-*` |
| Determinism | `python -m pipeline.run --landmarks … --landmarks-b … --video … --out out --self-check` |
| Contracts | `python contracts.py`, `npm --prefix packages/contracts test`, `npm --prefix apps/web test` |

## When something breaks

**Job ends `failed` with `review_failed`.** The grounded reviewer did not
answer, and by design that fails the job rather than shipping placeholder
coaching text. `job.json` → `error.message` has the reason, usually a missing
or rejected `OPENAI_API_KEY`. To demo anyway, set `REVIEW_REQUIRED=0`: the job
succeeds, the summary is prefixed `[UNREVIEWED]`, and a limitation says so.

**Timeline is empty / no phases.** The derived hold map found nothing to hold
onto — usually a moving camera, a climber too small in frame, or heavy
occlusion. Check `evidence.limitations`; the derivation reports its span and
cluster counts there. You can hand-author a map and pass `HOLDS_PATH` instead.

**Review page stuck on "Validating evidence…".** You are on `127.0.0.1:3000`.
Use `localhost:3000`.

**The page looks unstyled, or a CSS change has no effect.** Turbopack's dev
cache has served a stale `globals.css` more than once here — the source was
correct both times, and the browser simply never received the new rules. It is
silent: no console error, no build warning. If a style change does not appear:

```bash
# from apps/web
rm -rf .next && npm run dev
```

**Verify anything visual against a production build, not the dev server.**
`npm run build && npm start` compiles CSS from scratch and is what actually
ships. A dev-server screenshot is not evidence that the demo looks right.

**Mojibake in route names.** Every JSON read/write is pinned to UTF-8; if this
reappears, something new is doing file IO without `encoding="utf-8"` on Windows.

## What this build does not do

- No divergence is computed in CV. `divergence_candidates` is always `[]`; the
  grounded reviewer identifies the divergence from both attempts' phases,
  flags and metrics. The pipeline makes no causal claim.
- Holds are **derived from where limbs came to rest**, not detected. A hold
  nobody touched does not exist here, and a rest on a volume or a smear is
  indistinguishable from a hold. This is stated in every evidence document.
- Phase IDs are assigned per attempt, so `P3` in the failed clip and `P3` in
  the reference clip are not the same move. Phase-locked playback matches them
  by ID and is only meaningful when the two attempts follow the same sequence.
- Nothing is persisted beyond `services/cv/out/`. No database, no auth.
