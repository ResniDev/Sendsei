import assert from "node:assert/strict";
import test from "node:test";

import {
  buildConfirmedRouteAnalysis,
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

test("matches contacts only to confirmed target-color holds and explicit exceptions", () => {
  const routeMap = {
    analyzer_version: "browser-route-color-v1",
    coordinate_space: "normalized_display_upright",
    target_color: { space: "oklab", value: [.85, .02, .18], display_hex: "#f1d21c", tolerance: .11 },
    strict_off_color: true,
    framing: "standalone",
    confirmed_at: "2026-07-17T12:00:00.000Z",
    holds: [
      { id: "Y1", polygon: [[.15, .7], [.25, .7], [.25, .8], [.15, .8]], membership: "target_color", confidence: .9, role: "start", color: { display_hex: "#f1d21c", oklab: [.85, .02, .18], distance: 0 } },
      { id: "V1", polygon: [[.7, .25], [.82, .25], [.82, .38], [.7, .38]], membership: "manual_exception", confidence: 1, role: "finish", color: { display_hex: "#dddddd", oklab: [.8, 0, 0], distance: .2 } },
    ],
  };
  const analysis = buildConfirmedRouteAnalysis(routeMap, {
    failed: [zone("on-yellow", "left_wrist", .2, .75, 0, 600), zone("off-color", "right_wrist", .5, .5, 800, 1400), zone("on-volume", "right_wrist", .76, .31, 1600, 2200)],
    reference: [],
  });
  assert.equal(analysis.assignments.failed.get("on-yellow"), "Y1");
  assert.equal(analysis.assignments.failed.has("off-color"), false);
  assert.equal(analysis.assignments.failed.get("on-volume"), "V1");
  assert.deepEqual(analysis.sequences.failed.map((event) => event.holdId), ["Y1", "V1"]);
  assert.equal(analysis.holds.length, 2);
});

test("leaves a contact ambiguous when two confirmed polygons are equally plausible", () => {
  const routeMap = {
    analyzer_version: "browser-route-color-v1",
    coordinate_space: "normalized_display_upright",
    target_color: { space: "oklab", value: [.8, .1, .1], display_hex: "#dd5533", tolerance: .1 },
    strict_off_color: true,
    framing: "standalone",
    confirmed_at: "2026-07-17T12:00:00.000Z",
    holds: [
      { id: "A", polygon: [[.4, .4], [.5, .4], [.5, .5], [.4, .5]], membership: "target_color", confidence: .8, role: "unknown", color: { display_hex: "#dd5533", oklab: [.8, .1, .1], distance: 0 } },
      { id: "B", polygon: [[.5, .4], [.6, .4], [.6, .5], [.5, .5]], membership: "target_color", confidence: .8, role: "unknown", color: { display_hex: "#dd5533", oklab: [.8, .1, .1], distance: 0 } },
    ],
  };
  const analysis = buildConfirmedRouteAnalysis(routeMap, {
    failed: [zone("between", "left_wrist", .5, .45, 0, 600)],
    reference: [],
  });
  assert.equal(analysis.assignments.failed.has("between"), false);
});
