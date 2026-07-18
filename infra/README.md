# infra — R2 + Modal + Supabase (Gabo)

Production path for the analysis worker. **Status: code-complete scaffolding,
NOT deployed** — accounts/credentials are the Jul 20 task; the local worker
(`services/cv/worker/`) stands in until then and stays as the offline fallback.

## Architecture (from SENDSEI_TECH_STACK / GABO_PLAN)

1. Browser asks the web app for an upload slot → web calls `r2_presign.py`
   logic → browser `PUT`s the video **directly to R2** (presigned, ~5 min
   expiry, UUID key, exact content type). No video ever transits Vercel.
2. Web `HEAD`-validates size/type in R2, creates a job row in Supabase, and
   invokes the Modal worker with **object keys, never video bytes**.
3. `modal_app.py` runs the same `services/cv` pipeline (FFmpeg + MediaPipe in
   one image), writes evidence + frames + review reel back to R2, updates the
   job row. Web polls the job row.
4. Deletion: immediate Delete Attempt endpoint + R2 lifecycle rules —
   source 24–48 h, derivatives 7 days, consented demo pair kept separately.

## Files

- `modal_app.py` — Modal app: one image (FFmpeg + MediaPipe + pipeline),
  `run_analysis(job_id, keys)` entrypoint. Deploy: `modal deploy modal_app.py`.
- `r2_presign.py` — presigned PUT/GET + post-upload HEAD validation (S3 API).
- `r2_cors.json` — bucket CORS, restricted to the exact deployed origin
  (replace the placeholder before applying).
- `supabase_schema.sql` — `routes`, `attempts`, `analyses`, `consents`,
  `analysis_jobs`. Analyses stored as JSON documents — no per-frame rows.

## Deploy checklist (Jul 20)

- [ ] Create R2 bucket (private), apply `r2_cors.json` with the real origin.
- [ ] Create R2 API token (object read/write, this bucket only); set secrets.
- [ ] `modal secret create sendsei-r2 R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BUCKET=...`
- [ ] `modal deploy infra/modal_app.py` — **pin the FFmpeg build** in the image
      (x264 output is only byte-stable per build; record the exact version for
      the Jul 21 reproducibility freeze).
- [ ] Run `supabase_schema.sql` in the Supabase SQL editor; service-role key
      only on the server (web API routes), never in the browser.
- [ ] Lifecycle rules: uploads/ 48 h, derived/ 7 days; demo/ excluded.
- [ ] Limits enforced web-side: 45 s, 100 MB, one active job per session.
- [ ] End-to-end: clean browser + mobile network; cached demo must survive
      Modal/R2/OpenAI being down (local worker + committed fixtures).

## Secrets inventory

| Secret | Where it lives | Never in |
|---|---|---|
| R2 access key/secret | Modal secret + Vercel env | browser, repo |
| Supabase service-role key | Vercel env (server only) | browser, repo |
| OpenAI key | Vercel env (partner) | worker, repo |
| `ANALYSIS_PIPELINE_TOKEN` | Vercel env + Modal secret | browser |
