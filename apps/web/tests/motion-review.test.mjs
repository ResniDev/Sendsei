import assert from "node:assert/strict";
import test from "node:test";

import { validateGroundedReviewOutput } from "../../../packages/contracts/src/analysis.ts";
import { createMotionGroundedReview } from "../lib/analysis/motion-review.ts";

function motion(durationMs, movementStart, movementEnd, energy) {
  return {
    status: "completed",
    analyzerVersion: "browser-video-evidence-v1",
    durationMs,
    sampleCount: 18,
    sampledFrameSize: { width: 90, height: 160 },
    brightness: { mean: 0.5, minimum: 0.4, maximum: 0.6 },
    sharpness: { mean: 0.3, minimum: 0.2, maximum: 0.4 },
    movementThreshold: 0.03,
    motionTimeline: [
      { timestampMs: 500, energy: null, state: "stall" },
      { timestampMs: movementStart, energy, state: "movement" },
      { timestampMs: movementEnd, energy: energy + 0.01, state: "movement" },
      { timestampMs: durationMs - 500, energy: 0.01, state: "stall" },
    ],
    phases: [
      { phaseId: "observed_stall_01", kind: "stall", startMs: 0, endMs: movementStart, meanMotionEnergy: 0.01 },
      { phaseId: "observed_movement_01", kind: "movement", startMs: movementStart, endMs: movementEnd, meanMotionEnergy: energy },
      { phaseId: "observed_stall_02", kind: "stall", startMs: movementEnd, endMs: durationMs, meanMotionEnergy: 0.01 },
    ],
    keyMoments: {
      firstMovementMs: movementStart,
      peakMotionMs: movementEnd - 200,
      longestStall: { startMs: movementEnd, endMs: durationMs },
    },
    limitations: ["Pixel motion is not pose tracking."],
  };
}

function attempt(kind, evidence) {
  return {
    attempt: kind,
    asset_id: `asset-${kind}`,
    capture: {
      captured_at: "2026-07-17T12:00:00.000Z",
      source: "library",
      device: { form_factor: "phone", platform: "ios" },
      video: { duration_ms: evidence.durationMs, width_px: 1080, height_px: 1920, rotation_degrees: 0, mime_type: "video/mp4", size_bytes: 1000 },
    },
    client_quality: { analyzer_version: "phone-frame-v1", analyzed_at: "2026-07-17T12:00:00.000Z", sample_count: 6, mean_brightness: 0.5, dark_frame_ratio: 0, blown_frame_ratio: 0, detail_score: 0.5, rating: "good", warnings: [] },
    client_motion: evidence,
  };
}

test("builds an honest grounded review from real phone motion signals", () => {
  const output = createMotionGroundedReview("job_motion_001", {
    failed: attempt("failed", motion(12_000, 2_000, 9_000, 0.08)),
    reference: attempt("reference", motion(11_000, 2_000, 8_000, 0.06)),
  }, "https://sendsei.example", "2026-07-17T12:05:00.000Z");

  assert.equal(validateGroundedReviewOutput(output).valid, true);
  assert.match(output.evidence.attempts.failed.video_url, /\/videos\/failed$/);
  assert.equal(output.evidence.route.holds.length, 0);
  assert.equal(output.evidence.attempts.failed.phases.flatMap((phase) => phase.landmarks).length, 0);
  assert.match(output.review.first_divergence.inference, /cannot establish/i);
  assert(output.review.limitations.some((item) => item.includes("does not yet identify body joints")));
});
