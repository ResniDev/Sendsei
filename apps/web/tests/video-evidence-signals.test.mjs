import assert from "node:assert/strict";
import test from "node:test";

import {
  measureEvidenceFrame,
  motionEnergy,
  selectBrowserSampleTimestamps,
  summarizeVideoEvidence,
} from "../lib/analysis/video-evidence-signals.ts";

function pixels(values) {
  const data = new Uint8ClampedArray(values.length * 4);
  values.forEach((value, index) => {
    data[index * 4] = value;
    data[index * 4 + 1] = value;
    data[index * 4 + 2] = value;
    data[index * 4 + 3] = 255;
  });
  return { data, width: 2, height: values.length / 2 };
}

function frame(timestampMs, values) {
  return measureEvidenceFrame(pixels(values), timestampMs);
}

test("selects deterministic midpoint timestamps within a phone-conscious cap", () => {
  assert.deepEqual(selectBrowserSampleTimestamps(1_000, 4), [125, 375, 625, 875]);
  assert.equal(selectBrowserSampleTimestamps(45_000, 100).length, 36);
  assert.deepEqual(selectBrowserSampleTimestamps(0, 4), []);
});

test("measures actual brightness and spatial edge detail", () => {
  const dark = frame(100, [0, 0, 0, 0]);
  const edged = frame(200, [0, 255, 0, 255]);

  assert.equal(dark.brightness, 0);
  assert.equal(dark.sharpness, 0);
  assert.equal(edged.brightness, 0.5);
  assert(edged.sharpness > 0);
});

test("motion energy ignores a uniform exposure-only change", () => {
  const darker = frame(100, [20, 20, 20, 20]);
  const brighter = frame(200, [100, 100, 100, 100]);
  assert.equal(motionEnergy(darker, brighter), 0);
});

test("produces observed movement and stall phases from pixel changes", () => {
  const frames = [
    frame(100, [0, 0, 0, 0]),
    frame(200, [0, 0, 0, 0]),
    frame(300, [0, 255, 0, 255]),
    frame(400, [255, 0, 255, 0]),
    frame(500, [255, 0, 255, 0]),
    frame(600, [255, 0, 255, 0]),
  ];
  const evidence = summarizeVideoEvidence(700, { width: 2, height: 2 }, frames);

  assert.equal(evidence.status, "completed");
  assert.equal(evidence.durationMs, 700);
  assert.equal(evidence.sampleCount, 6);
  assert(evidence.phases.some((phase) => phase.kind === "movement"));
  assert(evidence.phases.some((phase) => phase.kind === "stall"));
  assert.notEqual(evidence.keyMoments.firstMovementMs, null);
  assert.notEqual(evidence.keyMoments.peakMotionMs, null);
  assert.notEqual(evidence.keyMoments.longestStall, null);
  assert(evidence.limitations.some((item) => item.includes("camera movement")));
});

test("refuses unordered evidence timestamps", () => {
  assert.throws(
    () => summarizeVideoEvidence(
      1_000,
      { width: 2, height: 2 },
      [frame(500, [0, 0, 0, 0]), frame(400, [0, 0, 0, 0])],
    ),
    /timestamps must be unique, ordered/,
  );
});

test("does not invent a movement moment in a static clip", () => {
  const evidence = summarizeVideoEvidence(
    1_000,
    { width: 2, height: 2 },
    [
      frame(100, [80, 80, 80, 80]),
      frame(300, [80, 80, 80, 80]),
      frame(500, [80, 80, 80, 80]),
      frame(700, [80, 80, 80, 80]),
      frame(900, [80, 80, 80, 80]),
    ],
  );

  assert.equal(evidence.keyMoments.firstMovementMs, null);
  assert.equal(evidence.keyMoments.peakMotionMs, null);
  assert.deepEqual(evidence.keyMoments.longestStall, { startMs: 0, endMs: 1_000 });
  assert.deepEqual(evidence.phases.map((phase) => phase.kind), ["stall"]);
});
