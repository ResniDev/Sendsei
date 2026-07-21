import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { CvEvidence } from "@sendsei/contracts";
import { createGroundedReview } from "../lib/openai/grounded-review.ts";

function usage(): never {
  console.error("Usage: node --env-file=.env.local --experimental-strip-types scripts/review-local.ts <cv_evidence.json> [result.json]");
  process.exit(2);
}

const evidenceArg = process.argv[2];
if (!evidenceArg) usage();
const evidencePath = resolve(evidenceArg);
const resultPath = resolve(process.argv[3] ?? `${evidencePath.slice(0, -5)}.result.json`);
const evidence = JSON.parse(await readFile(evidencePath, "utf8")) as CvEvidence;
const jobId = `local_${Date.now()}`;

const grounded = await createGroundedReview(evidence, jobId);
const bundle = {
  contract_version: evidence.contract_version,
  job_id: jobId,
  generated_at: new Date().toISOString(),
  evidence,
  review: grounded.review,
  provider: grounded.provider,
  model: grounded.model,
  ...(grounded.response_id ? { response_id: grounded.response_id } : {}),
  ...(grounded.usage ? { usage: grounded.usage } : {}),
};
await writeFile(resultPath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
console.log(`Grounded review: ${resultPath}`);
console.log(`Provider/model: ${grounded.provider}/${grounded.model}`);
