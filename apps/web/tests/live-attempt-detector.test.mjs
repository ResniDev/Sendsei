import assert from "node:assert/strict";
import test from "node:test";

const { createLiveAttemptDetector } = await import("../lib/analysis/live-attempt-detector.ts");

function update(timestampMs, y, coverage = 0.8) {
  return {
    status: "tracking",
    timestampMs,
    inferenceMs: 20,
    processingFps: 5,
    coverage,
    points: [],
    metrics: {
      torsoLeanDegrees: null,
      projectedCenter: { x: 0.5, y },
      leftElbowDegrees: null,
      rightElbowDegrees: null,
      leftKneeDegrees: null,
      rightKneeDegrees: null,
      movementStability: null,
    },
  };
}

function missingPoseUpdate(timestampMs) {
  const value = update(timestampMs, 0, 0.1);
  value.status = "insufficient";
  value.metrics.projectedCenter = null;
  return value;
}

test("only finishes after an established climb and sustained downward contact loss", () => {
  const detector = createLiveAttemptDetector();
  assert.equal(detector.observe(update(0, 0.35), 0).phase, "waiting");
  assert.equal(detector.observe(update(100, 0.35), 2).phase, "waiting");
  assert.equal(detector.observe(update(800, 0.36), 2).phase, "climbing");
  assert.equal(detector.observe(update(1_300, 0.54), 0).phase, "possible_fall");
  assert.deepEqual(detector.observe(update(2_600, 0.70), 0), { phase: "finished", reason: "fall" });
});

test("cancels a possible fall when route contact returns", () => {
  const detector = createLiveAttemptDetector();
  detector.observe(update(0, 0.3), 2);
  detector.observe(update(700, 0.31), 2);
  assert.equal(detector.observe(update(1_100, 0.5), 0).phase, "possible_fall");
  assert.equal(detector.observe(update(1_400, 0.48), 1).phase, "climbing");
});

test("keeps a fall candidate when the climber leaves the pose frame", () => {
  const detector = createLiveAttemptDetector();
  detector.observe(update(0, 0.3), 2);
  detector.observe(update(700, 0.31), 2);
  assert.equal(detector.observe(update(1_100, 0.5), 0).phase, "possible_fall");
  assert.equal(detector.observe(missingPoseUpdate(1_700), 0).phase, "possible_fall");
  assert.deepEqual(detector.observe(missingPoseUpdate(2_400), 0), { phase: "finished", reason: "fall" });
});
