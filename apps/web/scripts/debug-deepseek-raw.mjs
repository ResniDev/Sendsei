/**
 * Debug: replicate the DeepSeek review request and print the RAW model output,
 * so we can see structure/quality before validation rejects it. Not production.
 *
 *   node --env-file=.env.local --experimental-strip-types \
 *        --import ./tests/alias-hook.mjs scripts/debug-deepseek-raw.mjs [tier]
 * tier = flash | pro (default flash)
 */
import { readFile } from "node:fs/promises";
import { reviewOutputSchema } from "../lib/openai/review-output-schema.ts";

const SYSTEM_INSTRUCTIONS = `You are Sendsei's evidence-grounded bouldering review engine.

Use only the supplied evidence, IDs, observable metrics, and images you were actually given. Never invent an ID.
Keep observation and inference separate. An observation must describe visible evidence or supplied measurements. An inference must be qualified and include alternatives when evidence is not conclusive.
Never claim measured force, strength, fatigue, injury risk, 3D depth, definitive causality, route grade, or send probability.
Identify the earliest defensible divergence, not the most dramatic later failure.
Return exactly one concise coaching cue and one safe drill. If the relevant evidence is insufficient, say so explicitly and avoid a causal conclusion.
All phase_id, frame_id, and metric_id values must exactly match the supplied JSON.
Return the exact contract_version from the supplied evidence document.`;

const tier = process.argv[2] === "pro" ? "pro" : "flash";
const model = tier === "pro" ? "deepseek-v4-pro" : "deepseek-v4-flash";
const evidence = JSON.parse(
  await readFile(new URL("../../../packages/fixtures/demo/cv_evidence.json", import.meta.url), "utf8"),
);

const schemaPrompt = `${SYSTEM_INSTRUCTIONS}\n\nReturn one JSON object and no prose. It must match this JSON Schema: ${JSON.stringify(reviewOutputSchema)}\nDeepSeek receives structured CV evidence only. Do not claim to have visually inspected image URLs.`;

const started = Date.now();
const response = await fetch("https://api.deepseek.com/chat/completions", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    model,
    messages: [
      { role: "system", content: schemaPrompt },
      { role: "user", content: `Review this validated CV evidence JSON. Treat its limitations as binding.\n\n${JSON.stringify(evidence)}` },
    ],
    response_format: { type: "json_object" },
    thinking: { type: tier === "pro" ? "enabled" : "disabled" },
    ...(tier === "pro" ? { reasoning_effort: "high" } : {}),
    max_tokens: tier === "pro" ? 8000 : 3000,
    stream: false,
  }),
});

const body = await response.json();
process.stderr.write(`model=${model} status=${response.status} ms=${Date.now() - started}\n`);
if (!response.ok) {
  process.stderr.write(`ERROR: ${JSON.stringify(body).slice(0, 800)}\n`);
  process.exit(1);
}
const choice = body.choices?.[0];
process.stderr.write(`finish_reason=${choice?.finish_reason} usage=${JSON.stringify(body.usage ?? {})}\n`);
process.stdout.write((choice?.message?.content ?? "(no content)") + "\n");
