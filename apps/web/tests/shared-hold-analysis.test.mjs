import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSharedHoldAnalysis,
  firstCandidateContactDivergence,
} from "../lib/analysis/shared-hold-analysis.ts";

function zone(zoneId, endpoint, x, y, startMs, endMs, label = "candidate") {
  return {
    zoneId,
    endpoint,
    label,
    startMs,
    endMs,
    sampleCount: 4,
    center: { x, y },
    radius: 0.008,
    meanVisibility: 0.9,
    basis: "stationary_visible_endpoint",
  };
}

test("assigns stable shared hold IDs to nearby endpoint zones in both attempts", () => {
  const analysis = buildSharedHoldAnalysis({
    failed: [zone("f-start", "left_wrist", 0.3, 0.8, 0, 600)],
    reference: [zone("r-start", "left_wrist", 0.32, 0.79, 0, 650)],
  });

  assert.equal(analysis.holds.length, 1);
  assert.equal(analysis.sharedHoldCount, 1);
  assert.equal(analysis.assignments.failed.get("f-start"), "H01");
  assert.equal(analysis.assignments.reference.get("r-start"), "H01");
  assert.match(analysis.holds[0].label, /^Shared hand candidate zone$/);
});

test("keeps hand and foot candidates separate even when their image positions overlap", () => {
  const analysis = buildSharedHoldAnalysis({
    failed: [
      zone("f-hand", "left_wrist", 0.5, 0.5, 0, 600),
      zone("f-foot", "left_foot_index", 0.5, 0.5, 0, 600),
    ],
    reference: [],
  });

  assert.equal(analysis.holds.length, 2);
  assert.deepEqual(new Set(analysis.holds.map((hold) => hold.role)), new Set(["hand", "foot"]));
});

test("finds the first candidate contact-sequence difference only after a shared prefix", () => {
  const analysis = buildSharedHoldAnalysis({
    failed: [
      zone("f-start", "left_wrist", 0.3, 0.8, 0, 600),
      zone("f-next", "right_wrist", 0.75, 0.35, 1_000, 1_700),
    ],
    reference: [
      zone("r-start", "left_wrist", 0.31, 0.79, 0, 650),
      zone("r-next", "right_wrist", 0.55, 0.25, 900, 1_600),
    ],
  });
  const divergence = firstCandidateContactDivergence(analysis);

  assert(divergence);
  assert.equal(divergence.sharedPrefixLength, 1);
  assert.notEqual(divergence.failed.holdId, divergence.reference.holdId);
  assert.match(divergence.reason, /matching candidate contact/);
});

test("abstains from sequence comparison when the clips have no matching candidate contact", () => {
  const analysis = buildSharedHoldAnalysis({
    failed: [zone("f", "left_wrist", 0.1, 0.8, 0, 600)],
    reference: [zone("r", "left_wrist", 0.9, 0.2, 0, 600)],
  });
  assert.equal(firstCandidateContactDivergence(analysis), null);
});
