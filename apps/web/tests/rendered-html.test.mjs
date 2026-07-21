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

test("renders a validated sample review from the production Next runtime", async () => {
  const response = await render("/review");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Sample Game Review/);
  assert.match(html, /First divergence/);
  assert.match(html, /Settle over the right foot/);
});
