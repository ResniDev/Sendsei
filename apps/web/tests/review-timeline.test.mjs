import assert from "node:assert/strict";
import test from "node:test";

import { alignedTime } from "../lib/analysis/timeline-alignment.ts";

test("aligns playback inside matching movement phases", () => {
  const failed = [
    { phase_id: "P1", start_ms: 0, end_ms: 5000 },
    { phase_id: "P2", start_ms: 5000, end_ms: 10_000 },
  ];
  const reference = [
    { phase_id: "P1", start_ms: 0, end_ms: 4000 },
    { phase_id: "P2", start_ms: 4000, end_ms: 7000 },
  ];

  assert.equal(alignedTime(7500, 10_000, 7000, failed, reference), 5500);
});

test("falls back to duration ratio when phase IDs do not match", () => {
  assert.equal(alignedTime(
    3000,
    12_000,
    8000,
    [{ phase_id: "failed-only", start_ms: 0, end_ms: 12_000 }],
    [{ phase_id: "reference-only", start_ms: 0, end_ms: 8000 }],
  ), 2000);
});
