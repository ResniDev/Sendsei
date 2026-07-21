import assert from "node:assert/strict";
import test from "node:test";

import { chooseUploadExecutionMode, isTransientStatus, retryDelay } from "../app/analyze/analysis-client.ts";

test("retries only temporary HTTP failures", () => {
  for (const status of [408, 425, 429, 500, 503]) assert.equal(isTransientStatus(status), true);
  for (const status of [400, 401, 403, 404, 409, 422]) assert.equal(isTransientStatus(status), false);
});

test("honors Retry-After while keeping the wait bounded", () => {
  assert.equal(retryDelay(0, "3"), 3_000);
  assert.equal(retryDelay(0, "60"), 10_000);

  const calculated = retryDelay(2);
  assert.ok(calculated >= 2_800 && calculated <= 3_050);
});

test("uploads sequentially on phones, tablets, and constrained desktops", () => {
  const capableNetwork = { effectiveType: "4g", downlinkMbps: 20, saveData: false, hardwareConcurrency: 8, deviceMemoryGb: 8 };
  assert.equal(chooseUploadExecutionMode({ formFactor: "phone", ...capableNetwork }), "sequential");
  assert.equal(chooseUploadExecutionMode({ formFactor: "tablet", ...capableNetwork }), "sequential");
  assert.equal(chooseUploadExecutionMode({ formFactor: "desktop", ...capableNetwork, saveData: true }), "sequential");
  assert.equal(chooseUploadExecutionMode({ formFactor: "desktop", ...capableNetwork, effectiveType: "3g" }), "sequential");
  assert.equal(chooseUploadExecutionMode({ formFactor: "desktop", ...capableNetwork, downlinkMbps: 2 }), "sequential");
  assert.equal(chooseUploadExecutionMode({ formFactor: "desktop", ...capableNetwork, hardwareConcurrency: 2 }), "sequential");
  assert.equal(chooseUploadExecutionMode({ formFactor: "desktop", hardwareConcurrency: 8 }), "sequential");
});

test("uses parallel uploads only for a capable desktop and network", () => {
  assert.equal(chooseUploadExecutionMode({
    formFactor: "desktop",
    effectiveType: "4g",
    downlinkMbps: 20,
    saveData: false,
    hardwareConcurrency: 8,
    deviceMemoryGb: 8,
  }), "parallel");
});
