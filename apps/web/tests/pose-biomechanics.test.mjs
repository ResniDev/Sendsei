import assert from "node:assert/strict";
import test from "node:test";

import {
  bodyCenters,
  jointAngleDegrees,
  reachAndSpan,
  stationaryEndpointContactZones,
  torsoLeanDegrees,
} from "../lib/analysis/pose-biomechanics.ts";

const point = (x, y, visibility = 0.9) => [x, y, visibility];

function poseFrame(time_ms, values) {
  const points = Array(17).fill(null);
  if (values.left_wrist) points[5] = values.left_wrist;
  if (values.right_wrist) points[6] = values.right_wrist;
  if (values.left_heel) points[13] = values.left_heel;
  if (values.right_heel) points[14] = values.right_heel;
  if (values.left_foot_index) points[15] = values.left_foot_index;
  if (values.right_foot_index) points[16] = values.right_foot_index;
  return { time_ms, points };
}

test("computes observable 2D joint angles and rejects degenerate joints", () => {
  assert.equal(jointAngleDegrees({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }), 90);
  assert.equal(jointAngleDegrees({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }), 180);
  assert.equal(jointAngleDegrees({ x: 1, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }), null);
});

test("computes hip/shoulder centers and normalized reach/span", () => {
  const landmarks = {
    left_shoulder: { x: 0.3, y: 0.3 },
    right_shoulder: { x: 0.7, y: 0.3 },
    left_hip: { x: 0.4, y: 0.7 },
    right_hip: { x: 0.6, y: 0.7 },
    left_wrist: { x: 0.1, y: 0.3 },
    right_wrist: { x: 0.9, y: 0.3 },
  };

  assert.deepEqual(bodyCenters(landmarks), {
    shoulderCenter: { x: 0.5, y: 0.3 },
    hipCenter: { x: 0.5, y: 0.7 },
  });
  assert.deepEqual(reachAndSpan(landmarks), {
    leftArmReach: 0.2,
    rightArmReach: 0.2,
    wristSpan: 0.8,
    shoulderSpan: 0.4,
    wristSpanToTorso: 2,
  });
});

test("measures signed image-plane torso lean without claiming 3D balance", () => {
  assert.equal(torsoLeanDegrees({
    left_shoulder: { x: 0.5, y: 0.2 },
    right_shoulder: { x: 0.7, y: 0.2 },
    left_hip: { x: 0.3, y: 0.6 },
    right_hip: { x: 0.5, y: 0.6 },
  }), 26.565051);
  assert.equal(torsoLeanDegrees({
    left_shoulder: { x: 0.4, y: 0.2 },
    right_shoulder: { x: 0.6, y: 0.2 },
    left_hip: { x: 0.4, y: 0.6 },
    right_hip: { x: 0.6, y: 0.6 },
  }), 0);
  assert.equal(torsoLeanDegrees({}), null);
});

test("labels stationary endpoint zones candidate or ambiguous, never confirmed", () => {
  const frames = [
    poseFrame(0, {
      left_wrist: point(0.2, 0.3),
      right_wrist: point(0.8, 0.3, 0.6),
    }),
    poseFrame(200, {
      left_wrist: point(0.205, 0.3),
      right_wrist: point(0.81, 0.3, 0.6),
    }),
    poseFrame(400, {
      left_wrist: point(0.2, 0.305),
      right_wrist: point(0.8, 0.31, 0.6),
    }),
  ];
  const zones = stationaryEndpointContactZones(frames);

  assert.deepEqual(zones.map((zone) => zone.label).sort(), ["ambiguous", "candidate"]);
  assert(zones.every((zone) => zone.basis === "stationary_visible_endpoint"));
  assert(zones.every((zone) => !Object.values(zone).includes("confirmed")));
});

test("does not call a moving endpoint a contact-zone candidate", () => {
  const frames = [
    poseFrame(0, { left_wrist: point(0.1, 0.2) }),
    poseFrame(200, { left_wrist: point(0.3, 0.2) }),
    poseFrame(400, { left_wrist: point(0.5, 0.2) }),
  ];
  assert.deepEqual(stationaryEndpointContactZones(frames), []);
});
