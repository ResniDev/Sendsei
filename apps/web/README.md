# Sendsei web

The public Sendsei product shell and fixture-driven Game Review.

## Surfaces

- `/` — product story and sample entry point
- `/analyze` — phone-first capture, validation, direct upload, and status recovery
- `/upload` — compatibility redirect to `/analyze`
- `/confirm` — sample route-hold editor; real uploaded-job integration is still pending
- `/review` — synchronized fixture or validated job review with evidence levels and one cue

The web app consumes shared contracts and sample fixtures, runs advisory on-device motion and MediaPipe pose analysis, clusters stationary endpoints into shared candidate-hold zones, and persists uploaded jobs in hosted D1/R2. The analysis worker calls the internal review endpoint after CV evidence is ready; failed provider calls retain the deterministic grounded fallback.

## Authentication and model reviews

Personal analysis routes use Supabase Google OAuth with cookie-based PKCE sessions.
Supabase stores only job ownership, daily quota slots, and model-call metadata;
video and detailed evidence stay in the existing worker/R2 path. The public
landing page and fixture review remain available without signing in.
New accounts are restricted by the `public.hook_allowlisted_google_signup`
Before User Created hook, with the same email allowlist enforced again by the app.

The paid review endpoint is internal-only. The worker must send the same random
`REVIEW_SERVICE_TOKEN` configured in Vercel. `REVIEW_PROVIDER=deepseek` with
`REVIEW_MODEL_TIER=flash` selects `deepseek-v4-flash` in non-thinking mode;
`pro` selects `deepseek-v4-pro` with high reasoning effort. Set
`REVIEW_PROVIDER=openai` to use the existing Responses API path.

Copy `.env.example` for the full variable inventory. Real `sb_secret_...`,
DeepSeek, OpenAI, worker, and review tokens belong only in server-side secret
stores. A ChatGPT subscription does not provide OpenAI API credits.

### Google OAuth configuration

- Set `NEXT_PUBLIC_SITE_URL` in Vercel to the stable public production origin
  (for example `https://sendsei.vercel.app`). This keeps the OAuth callback
  deterministic rather than relying on a per-deployment URL.
- Google authorized origin: the stable public production domain.
- Google authorized redirect URI: `https://mhhnmqeiarmdoymvrase.supabase.co/auth/v1/callback`.
- Supabase Site URL: the same stable production domain.
- Supabase redirect allow list: `<production-origin>/auth/callback` and
  `http://localhost:3000/auth/callback` for development.
- In Supabase Authentication > Hooks, enable the **Before User Created** hook
  and set its URI to
  `pg-functions://postgres/public/hook_allowlisted_google_signup`. The hook is
  the authoritative registration gate; the web app repeats the exact same
  allowlist after login as defense in depth.
- Keep Vercel previews protected, but production must be public for judges and
  OAuth callbacks.

Use a stable alias or custom domain rather than a per-deployment Vercel URL.
Rotate a leaked provider key or internal token immediately in its provider and
in every server environment that consumes it.

## Run

```bash
npm install
npm run dev
```

## Check

```bash
npm test
npm run lint
```
