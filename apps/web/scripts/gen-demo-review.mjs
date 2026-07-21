/**
 * Generate a real grounded review for a cv_evidence document using the exact
 * production path (createGroundedReview: same system prompt, JSON schema, and
 * reference validation the /api/reviews route uses). Decoupled from the worker,
 * Supabase and auth so we can (a) confirm the DeepSeek key works and (b) bake a
 * real review into the demo fixtures.
 *
 * Run from apps/web:
 *   node --env-file=.env.local --experimental-strip-types \
 *        --import ./tests/alias-hook.mjs scripts/gen-demo-review.mjs [evidencePath] [outPath]
 *
 * Prints the review JSON to stdout; diagnostics to stderr. If outPath is given,
 * writes the review there too.
 */
import { readFile, writeFile } from "node:fs/promises";
import { createGroundedReview } from "../lib/openai/grounded-review.ts";

const evidencePath =
  process.argv[2] ??
  new URL("../../../packages/fixtures/demo/cv_evidence.json", import.meta.url);
const outPath = process.argv[3] ?? null;

const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
process.stderr.write(
  `evidence: contract=${evidence.contract_version} phases=${evidence.attempts?.failed?.phases?.length} frames=${evidence.evidence_frames?.length}\n`,
);

const started = Date.now();
try {
  const res = await createGroundedReview(evidence, "demo-user");
  process.stderr.write(
    `OK provider=${res.provider} model=${res.model} ms=${Date.now() - started} usage=${JSON.stringify(res.usage ?? {})}\n`,
  );
  const json = JSON.stringify(res.review, null, 2);
  if (outPath) {
    await writeFile(outPath, json + "\n", "utf8");
    process.stderr.write(`wrote ${outPath}\n`);
  }
  process.stdout.write(json + "\n");
} catch (e) {
  process.stderr.write(
    `FAILED code=${e?.code ?? "unknown"} retryable=${e?.retryable} msg=${e?.message}\n`,
  );
  if (e?.details?.length) process.stderr.write(`details: ${e.details.join("; ")}\n`);
  process.exit(1);
}
