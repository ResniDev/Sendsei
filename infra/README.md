# Infrastructure — R2 + Modal CV worker

The public product remains Next/Vercel. Modal exposes a private
`/v1/analysis` BFF for Vercel server routes and runs Gabo’s FFmpeg + MediaPipe
pipeline. The browser only receives a short-lived signed PUT URL; video bytes
never pass through Vercel or Modal.

## Production path

1. An authenticated Vercel API route creates a job through Modal.
2. Modal persists `analysis/<job>/job.json` in private R2 and returns exact-key
   upload URLs for the failed clip, plus a reference clip in comparison mode.
3. The phone uploads directly to private R2. Vercel forwards receipts to
   Modal, which HEAD-verifies type, size, and ETag before starting CV.
4. Modal stores normalized clips, evidence frames, `cv_evidence.json`, and
   `result.json` below `derived/<job>/`, then calls Vercel’s private
   `/api/reviews` endpoint. That endpoint owns the DeepSeek API key.
5. Vercel proxies status, result, frame, and video requests after verifying the
   logged-in job owner. Modal still requires its server-to-server bearer token
   on every `/v1` metadata and media endpoint.

`modal_app.py` implements this BFF and the worker. `r2_presign.py` supplies
the same exact-key signing rules for deployment checks. `r2_cors.json` is the
browser CORS policy for the production origin; update it if the production
domain changes before applying it to R2.

## Deploy

Create a private R2 bucket and an R2 API token scoped to read/write that bucket.
Then create the Modal secret (replace values, never commit them):

```powershell
modal secret create sendsei-cv-production `
  R2_ACCOUNT_ID=... `
  R2_ACCESS_KEY_ID=... `
  R2_SECRET_ACCESS_KEY=... `
  R2_BUCKET=sendsei-analysis `
  ANALYSIS_PIPELINE_TOKEN=<random-32+-byte-secret> `
  REVIEW_SERVICE_TOKEN=<same-secret-as-vercel> `
  REVIEW_SERVICE_URL=https://sendsei.vercel.app/api/reviews `
  WEB_APP_ORIGIN=https://sendsei.vercel.app

modal deploy infra/modal_app.py
```

Set the same `ANALYSIS_PIPELINE_TOKEN` in Vercel (server-only) as
`ANALYSIS_PIPELINE_TOKEN`. Set `ANALYSIS_PIPELINE_URL` to the deployed Modal
`analysis_bff` URL. Set `REVIEW_SERVICE_TOKEN`, `REVIEW_PROVIDER=deepseek`,
and `DEEPSEEK_API_KEY` only in Vercel. Do not put any of these in a
`NEXT_PUBLIC_` variable.

After deployment, record `modal run infra/modal_app.py::ffmpeg_version` and
configure R2 lifecycle deletion for `analysis/` sources after 48 hours and
`derived/` artifacts after 7 days (with any retained-demo prefix excluded).

## Secret inventory

| Secret | Location |
| --- | --- |
| R2 account ID and scoped API credentials | Modal secret only |
| `ANALYSIS_PIPELINE_TOKEN` | Vercel server env + Modal secret |
| `REVIEW_SERVICE_TOKEN` | Vercel server env + Modal secret |
| `DEEPSEEK_API_KEY` | Vercel server env only |
| `REVIEW_SERVICE_URL`, `WEB_APP_ORIGIN` | Modal secret |
