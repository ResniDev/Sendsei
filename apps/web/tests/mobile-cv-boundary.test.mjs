import assert from "node:assert/strict";
import test from "node:test";

import { createCandidateContactTracker } from "../lib/analysis/live-contact-analysis.ts";
import { isCvWorkerEventV1 } from "../lib/analysis/cv-task.ts";

const route = {
  analyzer_version: "browser-route-color-v1",
  coordinate_space: "normalized_display_upright",
  target_color: { space: "oklab", value: [0.5, 0.1, 0.1], display_hex: "#ff0099", tolerance: 0.1 },
  strict_off_color: true,
  framing: "standalone",
  holds: [{ id: "H1", polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]], membership: "target_color", confidence: 1, color: { display_hex: "#ff0099", oklab: [0.5, 0.1, 0.1], distance: 0 } }],
  confirmed_at: "2026-07-21T12:00:00.000Z",
};

test("labels a persistent low-velocity wrist intersection as a candidate only", () => {
  const track = createCandidateContactTracker(200, 0.5);
  const points = Array(17).fill(null);
  points[5] = [0.5, 0.5, 0.9];
  assert.deepEqual(track(points, route, 0), []);
  points[5] = [0.505, 0.5, 0.9];
  assert.deepEqual(track(points, route, 250), [{ holdId: "H1", endpoint: "left_hand" }]);
});

test("rejects malformed and incomplete terminal worker events", () => {
  assert.equal(isCvWorkerEventV1({ version: 1, job_id: "job_123456", state: "processing", stage: "detecting_pose", percent: 40 }), true);
  assert.equal(isCvWorkerEventV1({ version: 1, job_id: "job_123456", state: "succeeded", stage: "complete", percent: 100 }), false);
  assert.equal(isCvWorkerEventV1({ version: 1, job_id: "job_123456", state: "processing", stage: "detecting_pose", percent: 101 }), false);
});
