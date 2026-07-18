# Sendsei web

The public Sendsei product shell and fixture-driven Game Review.

## Surfaces

- `/` — product story and sample entry point
- `/analyze` — phone-first capture, validation, direct upload, and status recovery
- `/upload` — compatibility redirect to `/analyze`
- `/confirm` — sample route-hold editor; real uploaded-job integration is still pending
- `/review` — synchronized fixture or validated job review with evidence levels and one cue

The web app consumes shared contracts and sample fixtures, runs advisory on-device motion and MediaPipe pose analysis, clusters stationary endpoints into shared candidate-hold zones, and persists uploaded jobs in hosted D1/R2. The structured OpenAI review endpoint and server CV package exist, but neither is yet wired as the authoritative hosted result path.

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
