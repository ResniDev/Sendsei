import assert from "node:assert/strict";
import test from "node:test";

import { classifyVisibleHoldShape } from "../lib/analysis/hold-appearance.ts";

test("abstains from hold type when geometry is only a synthetic endpoint zone", () => {
  const result = classifyVisibleHoldShape([[0.1, 0.1], [0.2, 0.1], [0.2, 0.2], [0.1, 0.2]], "endpoint_zone_only");
  assert.equal(result.visible_shape, "unclassified");
  assert.equal(result.grip_type, "unknown");
  assert.equal(result.confidence, 0);
});

test("classifies visible polygon shape but does not invent grip type", () => {
  const result = classifyVisibleHoldShape([[0.1, 0.1], [0.4, 0.1], [0.4, 0.14], [0.1, 0.14]], "confirmed_wall_polygon");
  assert.equal(result.visible_shape, "elongated");
  assert.equal(result.grip_type, "unknown");
  assert(result.confidence > 0.5);
  assert.match(result.note, /clear hold crop or user confirmation/i);
});
