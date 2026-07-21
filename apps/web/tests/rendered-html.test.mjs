import assert from "node:assert/strict";
import test from "node:test";

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${pathname}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(new Request(`http://localhost${pathname}`, { headers: { accept: "text/html" } }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
}

test("renders the Sendsei landing page", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /See the move that changed the send/);
  assert.match(html, /Try the sample review/);
  assert.match(html, /Analyze on my phone/);
  assert.equal((html.match(/data-hold-id=/g) ?? []).length, 25);
  assert.match(html, /sendsei-holds-logo-classic-clean\.png/);
  assert.match(html, /Place the blue route/);
  assert.match(html, /data-placement-editor-handle/);
  assert.match(html, /Move panel/);
  assert.match(html, /Edit final logo/);
  assert.match(html, /both layouts save independently/);
  assert.doesNotMatch(html, /codex-preview|SkeletonPreview|react-loading-skeleton/);
});

test("renders a validated sample review", async () => {
  const response = await render("/review");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Sample Game Review/);
  assert.match(html, /First divergence/);
  assert.match(html, /Settle over the right foot/);
});
