import assert from "node:assert/strict";
import test from "node:test";

import { isTransientStatus, retryDelay } from "../app/analyze/analysis-client.ts";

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
