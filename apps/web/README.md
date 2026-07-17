# Sendsei web

The public Sendsei product shell and fixture-driven Game Review.

## Surfaces

- `/` — product story and sample entry point
- `/analyze` — phone-first capture, validation, direct upload, and status recovery
- `/upload` — compatibility redirect to `/analyze`
- `/confirm` — route-hold confirmation prototype
- `/review` — synchronized fixture or validated job review with evidence levels and one cue

The web app consumes shared types from `../../packages/contracts/` and manual data from `../../packages/fixtures/sample/`. It exposes a provider-neutral facade for Gabo's worker and performs grounded OpenAI review generation, but intentionally contains no CV implementation or object-storage infrastructure.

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
