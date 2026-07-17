# Sendsei web

The public Sendsei product shell and fixture-driven Game Review.

## Surfaces

- `/` — product story and sample entry point
- `/upload` — local clip-selection prototype
- `/confirm` — route-hold confirmation prototype
- `/review` — synchronized fixture review with evidence levels and one cue

The web app consumes shared types from `../../packages/contracts/` and manual data from `../../packages/fixtures/sample/`. It intentionally contains no CV worker, upload infrastructure, database, or authentication.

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
