import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function worker() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${Math.random()}`);
  return (await import(workerUrl.href)).default;
}

function runtime() {
  return {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  };
}

const context = { waitUntil() {}, passThroughOnException() {} };

test("rejects invalid clip metadata before contacting the pipeline", async () => {
  const app = await worker();
  const response = await app.fetch(
    new Request("http://localhost/api/analysis/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session_id: "short" }),
    }),
    runtime(),
    context,
  );
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, "invalid_request");
  assert.ok(body.error.details.length >= 3);
});

test("keeps clips on-device when the analysis worker is not configured", async () => {
  const app = await worker();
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
  const response = await app.fetch(
    new Request("http://localhost/api/analysis/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contract_version: "0.1.0",
        client_request_id: "session_test_123",
        attempts: {
          failed: { attempt: "failed", asset_id: "asset-failed", capture },
          reference: { attempt: "reference", asset_id: "asset-reference", capture },
        },
        consent: { analyze_video: true, retain_video: false },
      }),
    }),
    runtime(),
    context,
  );
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.error.code, "pipeline_not_configured");
  assert.match(body.error.message, /not left this device/i);
});

test("rejects mismatched upload receipts before contacting the pipeline", async () => {
  const app = await worker();
  const response = await app.fetch(
    new Request("http://localhost/api/analysis/jobs/job_123/uploads-complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contract_version: "0.1.0",
        client_request_id: "phone-request-1",
        asset_ids: { failed: "asset-failed", reference: "asset-reference" },
        upload_receipts: {
          failed: { asset_id: "wrong-asset", size_bytes: 1000 },
          reference: { asset_id: "asset-reference", size_bytes: 2000 },
        },
      }),
    }),
    runtime(),
    context,
  );
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.code, "invalid_request");
  assert(body.error.details.some((detail) => detail.includes("must match")));
});

test("requires a server-side OpenAI key for grounded review generation", async () => {
  const app = await worker();
  const evidence = JSON.parse(
    await readFile(new URL("../../../packages/fixtures/sample/cv_evidence.json", import.meta.url), "utf8"),
  );
  const response = await app.fetch(
    new Request("http://localhost/api/reviews", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session_id: "session_test_123", evidence }),
    }),
    runtime(),
    context,
  );
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.error.code, "openai_not_configured");
});
