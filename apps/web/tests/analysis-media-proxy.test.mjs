import assert from "node:assert/strict";
import test from "node:test";
import { forwardMediaToPipeline } from "../lib/analysis/pipeline-client.ts";

test("proxies private R2 media with worker auth and byte ranges", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.ANALYSIS_PIPELINE_URL;
  const originalToken = process.env.ANALYSIS_PIPELINE_TOKEN;
  let observed;
  process.env.ANALYSIS_PIPELINE_URL = "https://worker.example";
  process.env.ANALYSIS_PIPELINE_TOKEN = "worker-secret";
  globalThis.fetch = async (url, init) => {
    observed = { url: String(url), init };
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 206,
      headers: {
        "content-type": "video/mp4",
        "content-length": "3",
        "content-range": "bytes 4-6/10",
        "accept-ranges": "bytes",
      },
    });
  };
  try {
    const response = await forwardMediaToPipeline(
      "/v1/analysis/jobs/job_123/videos/failed",
      "bytes=4-6",
    );
    assert.equal(observed.url, "https://worker.example/v1/analysis/jobs/job_123/videos/failed");
    assert.equal(observed.init.headers.Authorization, "Bearer worker-secret");
    assert.equal(observed.init.headers.Range, "bytes=4-6");
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes 4-6/10");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.ANALYSIS_PIPELINE_URL;
    else process.env.ANALYSIS_PIPELINE_URL = originalUrl;
    if (originalToken === undefined) delete process.env.ANALYSIS_PIPELINE_TOKEN;
    else process.env.ANALYSIS_PIPELINE_TOKEN = originalToken;
  }
});

test("does not attempt media access without a configured worker", async () => {
  const originalUrl = process.env.ANALYSIS_PIPELINE_URL;
  delete process.env.ANALYSIS_PIPELINE_URL;
  try {
    const response = await forwardMediaToPipeline("/private/video", null);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /not connected/i);
  } finally {
    if (originalUrl !== undefined) process.env.ANALYSIS_PIPELINE_URL = originalUrl;
  }
});
