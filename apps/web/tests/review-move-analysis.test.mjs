import assert from "node:assert/strict";
import test from "node:test";

import { buildMoveAnalysis } from "../lib/analysis/review-move-analysis.ts";

const review = {
  first_divergence: { phase_id: "P3" },
  timeline_marks: [
    { phase_id: "P1", at_ms: 100, category: "observed", note: "Stable setup.", metric_ids: [] },
    { phase_id: "P3", at_ms: 2200, category: "calculated", note: "First measured change.", metric_ids: ["M3"] },
  ],
};

function phase(phase_id, extras = {}) {
  return {
    phase_id,
    label: `Move ${phase_id}`,
    start_ms: 0,
    end_ms: 1000,
    evidence_quality: "high",
    low_quality_reasons: [],
    ...extras,
  };
}

test("labels the first divergence as the turning point without inventing a score", () => {
  const output = buildMoveAnalysis([phase("P1"), phase("P3")], review);
  assert.equal(output[0].verdict, "steady");
  assert.equal(output[1].verdict, "turning_point");
  assert.equal(output[1].atMs, 2200);
  assert.equal(output[1].note, "First measured change.");
  assert.equal("score" in output[1], false);
});

test("uses Gabo's deterministic flags and keeps low-visibility phases uncertain", () => {
  const flagged = phase("P2", {
    flags: [{ kind: "regrab", window: { start_ms: 500 }, metric_ids: ["M2"] }],
  });
  const uncertain = phase("P4", {
    evidence_quality: "low",
    flags: [{ kind: "low_visibility", window: { start_ms: 800 }, metric_ids: [] }],
  });
  const output = buildMoveAnalysis([flagged, uncertain], review);
  assert.equal(output[0].verdict, "attention");
  assert.equal(output[0].metricIds[0], "M2");
  assert.equal(output[1].verdict, "unclear");
});
