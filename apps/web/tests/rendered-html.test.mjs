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

async function render(pathname = "/") {
  return fetch(`${server.origin}${pathname}`, { headers: { accept: "text/html" } });
}

test("renders the Sendsei landing page from the production Next runtime", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /See the move that changed the send/);
  assert.match(html, /Try the sample review/);
  assert.match(html, /Analyze on my phone/);
  assert.equal((html.match(/data-hold-id=/g) ?? []).length, 25);
  assert.match(html, /sendsei-holds-logo-classic-clean\.png/);
  assert.doesNotMatch(html, /codex-preview|SkeletonPreview|react-loading-skeleton/);
});

test("renders the validated real-video AI review from the production Next runtime", async () => {
  const response = await render("/review");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /AI Game Review/);
  assert.match(html, /Access the Inaccessible/);
  assert.match(html, /AI analysis engine[\s\S]*Analysis/i);
  assert.doesNotMatch(html, /DeepSeek|deepseek-v4/i);
  assert.match(html, /focus on planting your feet/);
  assert.doesNotMatch(html, /North Wall|Lime V4|Sample game review/i);
});
