import assert from "node:assert/strict";
import test from "node:test";

import { validateCreateAnalysisRequest } from "../../../packages/contracts/src/analysis.ts";

import {
  buildPoseFrameObservation,
  MEDIAPIPE_POSE_LANDMARK_NAMES,
  selectAdaptivePoseTimestamps,
  selectPoseSampleTimestamps,
  SENDSEI_POSE_LANDMARK_NAMES,
  summarizePoseCoverage,
} from "../lib/analysis/pose-evidence.ts";

const landmark = (visibility = 0.9) => ({ x: 0.5, y: 0.5, z: -0.1, visibility });

test("maps MediaPipe's 33 indexes into the fixed 17-name evidence order", () => {
  assert.equal(MEDIAPIPE_POSE_LANDMARK_NAMES.length, 33);
  assert.equal(MEDIAPIPE_POSE_LANDMARK_NAMES[11], "left_shoulder");
  assert.equal(MEDIAPIPE_POSE_LANDMARK_NAMES[15], "left_wrist");
  assert.equal(MEDIAPIPE_POSE_LANDMARK_NAMES[29], "left_heel");
  assert.equal(MEDIAPIPE_POSE_LANDMARK_NAMES[31], "left_foot_index");
  assert.equal(SENDSEI_POSE_LANDMARK_NAMES.length, 17);
});

test("uses null for low-visibility, non-finite, or implausibly out-of-frame points", () => {
  const raw = Array.from({ length: 33 }, () => landmark());
  raw[12] = landmark(0.2);
  raw[15] = { ...landmark(), x: 1.6 };
  raw[16] = { ...landmark(), y: Number.NaN };
  const observation = buildPoseFrameObservation(100, raw, 0.55);

  assert.equal(observation.frame.points.length, 17);
  assert.equal(observation.frame.points[2], null);
  assert.equal(observation.frame.points[5], null);
  assert.equal(observation.frame.points[6], null);
  assert.deepEqual(observation.frame.points[1], [0.5, 0.5, 0.9]);
});

test("reports requested, usable, and point coverage without filling gaps", () => {
  const full = buildPoseFrameObservation(100, Array.from({ length: 33 }, () => landmark()));
  const empty = buildPoseFrameObservation(200, undefined);
  const summary = summarizePoseCoverage([full, empty]);

  assert.equal(full.coverage, 1);
  assert.equal(full.usable, true);
  assert.deepEqual(empty.frame.points, Array(17).fill(null));
  assert.equal(summary.usableFrameRatio, 0.5);
  assert.equal(summary.coverage, 0.5);
});

test("selects monotonically increasing midpoint samples between 6 and 24", () => {
  assert.deepEqual(selectPoseSampleTimestamps(1_000, 4), [83, 250, 417, 583, 750, 917]);
  const capped = selectPoseSampleTimestamps(45_000, 100);
  assert.equal(capped.length, 24);
  assert(capped.every((value, index) => index === 0 || value > capped[index - 1]));
});

test("keeps a bounded baseline while adding motion-priority pose samples", () => {
  const timestamps = selectAdaptivePoseTimestamps(30_000, 16, [4_000, 4_250, 12_000, 28_000]);
  assert(timestamps.length <= 16);
  assert(timestamps.includes(4_000));
  assert(timestamps.includes(12_000));
  assert(timestamps.every((value, index) => index === 0 || value > timestamps[index - 1]));
});

test("compact pose evidence validates inside the shared ingestion contract", () => {
  const observations = Array.from({ length: 8 }, (_, index) => (
    buildPoseFrameObservation(
      500 + index * 500,
      Array.from({ length: 33 }, () => landmark()),
    )
  ));
  const client_pose = {
    status: "completed",
    analyzer_version: "mediapipe-pose-lite-v1",
    model: "pose_landmarker_lite_float16",
    coordinate_space: "normalized_display_upright",
    source_size: { width_px: 1080, height_px: 1920 },
    duration_ms: 5_000,
    requested_sample_count: 8,
    usable_frame_count: 8,
    coverage: 1,
    landmark_names: [...SENDSEI_POSE_LANDMARK_NAMES],
    frames: observations.map((observation) => observation.frame),
    limitations: ["Normalized 2D observations are not calibrated wall depth."],
  };
  const capture = {
    captured_at: "2026-07-17T16:00:00.000Z",
    source: "camera",
    device: { form_factor: "phone", platform: "android" },
    video: {
      duration_ms: 5_000,
      width_px: 1080,
      height_px: 1920,
      rotation_degrees: 0,
      mime_type: "video/mp4",
      size_bytes: 1_000_000,
    },
  };
  const validation = validateCreateAnalysisRequest({
    contract_version: "0.1.0",
    client_request_id: "pose-contract-test",
    attempts: {
      failed: { attempt: "failed", asset_id: "failed", capture, client_pose },
      reference: { attempt: "reference", asset_id: "reference", capture, client_pose },
    },
    consent: { analyze_video: true, retain_video: false },
  });

  assert.deepEqual(validation, { valid: true, errors: [] });
});
