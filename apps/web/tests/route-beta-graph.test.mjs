import assert from "node:assert/strict";
import test from "node:test";

import { buildRouteBetaGraph } from "../lib/analysis/route-beta-graph.ts";

function hold(id, x, y, role = "unknown") {
  return { id, label: id, polygon: [[x - .02, y - .02], [x + .02, y - .02], [x + .02, y + .02], [x - .02, y + .02]], centroid: [x, y], role };
}

function poseFrames() {
  return Array.from({ length: 5 }, (_, index) => {
    const points = Array(17).fill(null);
    points[1] = [.4, .3, .9];
    points[2] = [.6, .3, .9];
    points[7] = [.45, .5, .9];
    points[8] = [.55, .5, .9];
    return { time_ms: index * 500, points };
  });
}

function event(attempt, holdId, startMs) {
  return { attempt, limb: "right_hand", holdId, startMs, endMs: startMs + 400, confidence: .8, status: "candidate" };
}

test("uses a successful reference sequence as the primary plausible beta", () => {
  const holds = [hold("H1", .3, .8, "start"), hold("H2", .55, .5), hold("H3", .45, .2, "finish")];
  const graph = buildRouteBetaGraph(holds, {
    failed: [event("failed", "H1", 0), event("failed", "H2", 900)],
    reference: [event("reference", "H1", 0), event("reference", "H2", 700), event("reference", "H3", 1400)],
  }, poseFrames(), true);
  assert.equal(graph.suggested.source, "reference_observed");
  assert.deepEqual(graph.suggested.hold_ids, ["H1", "H2", "H3"]);
  assert(graph.edges.some((edge) => edge.source === "observed_reference"));
});

test("computes a deterministic 2D path and abstains without pose scale", () => {
  const holds = [hold("H1", .4, .8, "start"), hold("H2", .5, .5), hold("H3", .45, .2, "finish")];
  const sequences = { failed: [event("failed", "H1", 0)], reference: [] };
  const graph = buildRouteBetaGraph(holds, sequences, poseFrames(), false);
  assert.equal(graph.suggested.source, "computed_2d");
  assert.equal(graph.suggested.hold_ids[0], "H1");
  assert.equal(graph.suggested.hold_ids.at(-1), "H3");
  const abstained = buildRouteBetaGraph(holds, sequences, [], false);
  assert.equal(abstained.suggested.source, "unavailable");
});

test("creates observed transitions only for the same limb", () => {
  const holds = [hold("H1", .3, .8), hold("H2", .6, .6), hold("H3", .45, .3)];
  const left = (holdId, startMs) => ({ ...event("reference", holdId, startMs), limb: "left_hand" });
  const right = (holdId, startMs) => ({ ...event("reference", holdId, startMs), limb: "right_hand" });
  const graph = buildRouteBetaGraph(holds, {
    failed: [],
    reference: [left("H1", 0), right("H2", 50), left("H3", 500)],
  }, poseFrames(), true);
  const observed = graph.edges.filter((edge) => edge.source === "observed_reference");
  assert.deepEqual(observed.map((edge) => [edge.from_hold_id, edge.to_hold_id]), [["H1", "H3"]]);
  assert(observed[0].reach_ratio > 0);
});
