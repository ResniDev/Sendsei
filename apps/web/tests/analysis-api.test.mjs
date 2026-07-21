import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startNextTestServer } from "./next-test-server.mjs";

let server;

before(async () => {
  server = await startNextTestServer();
});

after(async () => {
  await server?.close();
});

test("requires Google login before creating an analysis job", async () => {
  const response = await fetch(`${server.origin}/api/analysis/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contract_version: "0.2.0" }),
  });
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.error.code, "unauthorized");
  assert.match(body.error.message, /sign in with google/i);
});

test("requires the job owner before accepting upload completion", async () => {
  const response = await fetch(`${server.origin}/api/analysis/jobs/job_123/uploads-complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contract_version: "0.2.0" }),
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "unauthorized");
});

test("requires the job owner before proxying private analysis media", async () => {
  const response = await fetch(`${server.origin}/api/analysis/jobs/job_123/videos/failed`);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "unauthorized");
});

test("hides the DeepSeek review endpoint without its server bearer token", async () => {
  const response = await fetch(`${server.origin}/api/reviews`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ job_id: "job_123", evidence: {} }),
  });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, "not_found");
});
