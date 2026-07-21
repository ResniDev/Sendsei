import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * These exercise the App Router route handlers directly.
 *
 * They previously imported `../dist/server/index.js` and called a Cloudflare
 * Worker `fetch(request, env, ctx)` handler — an artefact of the vinext starter
 * this app was scaffolded from. `next build` has never produced that file, so
 * the whole suite failed at import and the assertions below never ran.
 */

const capture = {
  captured_at: "2026-07-17T16:00:00.000Z",
  source: "library",
  device: { form_factor: "phone", platform: "ios" },
  video: {
    file_name: "attempt.mp4",
    last_modified_ms: 1_752_768_000_000,
    size_bytes: 10_000_000,
    mime_type: "video/mp4",
    duration_ms: 24_000,
    width_px: 1080,
    height_px: 1920,
    rotation_degrees: 0,
  },
};

async function postJson(routePath, url, body) {
  const { POST } = await import(routePath);
  return POST(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

test("rejects invalid clip metadata before contacting the pipeline", async () => {
  const response = await postJson(
    "../app/api/analysis/jobs/route.ts",
    "http://localhost/api/analysis/jobs",
    { session_id: "short" },
  );
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, "invalid_request");
  assert.ok(body.error.details.length >= 3);
});

test("keeps clips on-device when the analysis worker is not configured", async () => {
  const previous = process.env.ANALYSIS_PIPELINE_URL;
  delete process.env.ANALYSIS_PIPELINE_URL;
  try {
    const response = await postJson(
      "../app/api/analysis/jobs/route.ts",
      "http://localhost/api/analysis/jobs",
      {
        contract_version: "0.1.0",
        client_request_id: "session_test_123",
        attempts: {
          failed: { attempt: "failed", asset_id: "asset-failed", capture },
          reference: { attempt: "reference", asset_id: "asset-reference", capture },
        },
        consent: { analyze_video: true, retain_video: false },
      },
    );
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error.code, "pipeline_not_configured");
    assert.match(body.error.message, /not left this device/i);
  } finally {
    if (previous !== undefined) process.env.ANALYSIS_PIPELINE_URL = previous;
  }
});

test("requires a server-side OpenAI key for grounded review generation", async () => {
  const previous = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const evidence = JSON.parse(
      await readFile(
        new URL("../../../packages/fixtures/sample/cv_evidence.json", import.meta.url),
        "utf8",
      ),
    );
    const response = await postJson(
      "../app/api/reviews/route.ts",
      "http://localhost/api/reviews",
      { session_id: "session_test_123", evidence },
    );
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error.code, "openai_not_configured");
  } finally {
    if (previous !== undefined) process.env.OPENAI_API_KEY = previous;
  }
});

test("serves clips and frames but nothing else from the media proxy", async () => {
  const { GET } = await import("../app/api/analysis/jobs/[jobId]/media/[...path]/route.ts");
  const call = (path) =>
    GET(new Request("http://localhost/media"), {
      params: Promise.resolve({ jobId: "job-20260720123456-abcdef", path }),
    });

  // The proxy must not become a general read channel into the worker.
  for (const path of [["result"], ["job.json"], ["frames", "..", "job.json"]]) {
    const response = await call(path);
    assert.equal(response.status, 404, `expected 404 for ${path.join("/")}`);
  }

  // An allowed path gets past the guard and fails only on the missing worker.
  const previous = process.env.ANALYSIS_PIPELINE_URL;
  delete process.env.ANALYSIS_PIPELINE_URL;
  try {
    const response = await call(["videos", "reference.mp4"]);
    assert.equal(response.status, 503);
  } finally {
    if (previous !== undefined) process.env.ANALYSIS_PIPELINE_URL = previous;
  }
});
