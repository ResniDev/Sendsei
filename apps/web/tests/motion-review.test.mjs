import assert from "node:assert/strict";
import test from "node:test";

import { validateGroundedReviewOutput } from "../../../packages/contracts/src/analysis.ts";
import { createMotionGroundedReview, createStandaloneMotionReview } from "../lib/analysis/motion-review.ts";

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

const poseNames = [
  "nose", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
  "left_wrist", "right_wrist", "left_hip", "right_hip", "left_knee", "right_knee",
  "left_ankle", "right_ankle", "left_heel", "right_heel", "left_foot_index", "right_foot_index",
];

function pose(elbowX) {
  const coordinates = {
    nose: [0.5, 0.15], left_shoulder: [0.42, 0.28], right_shoulder: [0.58, 0.28],
    left_elbow: [elbowX, 0.42], right_elbow: [0.66, 0.42], left_wrist: [0.28, 0.55], right_wrist: [0.72, 0.55],
    left_hip: [0.45, 0.55], right_hip: [0.55, 0.55], left_knee: [0.43, 0.73], right_knee: [0.57, 0.73],
    left_ankle: [0.4, 0.9], right_ankle: [0.6, 0.9], left_heel: [0.39, 0.91], right_heel: [0.59, 0.91],
    left_foot_index: [0.42, 0.93], right_foot_index: [0.62, 0.93],
  };
  const frames = Array.from({ length: 18 }, (_, index) => ({
    time_ms: 600 + index * 600,
    points: poseNames.map((name) => [...coordinates[name], 0.92]),
  }));
  return {
    status: "completed",
    analyzer_version: "mediapipe-pose-lite-v1",
    model: "pose_landmarker_lite_float16",
    coordinate_space: "normalized_display_upright",
    source_size: { width_px: 1080, height_px: 1920 },
    duration_ms: 12_000,
    requested_sample_count: 18,
    usable_frame_count: 18,
    coverage: 1,
    landmark_names: poseNames,
    frames,
    limitations: ["2D phone pose only."],
  };
}

function contactPose(nextRightWristX) {
  const evidence = pose(0.34);
  evidence.frames.forEach((frame, index) => {
    const x = index < 3 ? 0.72 : index === 3 ? 0.64 : index === 4 ? 0.58 : nextRightWristX;
    frame.points[6] = [x, index < 5 ? 0.55 : 0.32, 0.92];
  });
  return evidence;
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
  assert(output.review.limitations.some((item) => item.includes("Pose evidence was unavailable")));
});

test("builds a single-attempt game review without inventing a successful reference", () => {
  const clip = attempt("failed", motion(12_000, 2_000, 9_000, 0.08));
  clip.client_pose = pose(0.34);
  const output = createStandaloneMotionReview("job_standalone_001", clip, "https://sendsei.example", "2026-07-17T12:05:00.000Z");

  assert.equal(validateGroundedReviewOutput(output).valid, true);
  assert.equal(output.review.analysis_mode, "standalone");
  assert.equal(output.evidence.attempts.reference, undefined);
  assert.equal(output.review.first_divergence.reference_frame_id, undefined);
  assert.equal(output.review.timeline_marks.length, 3);
  assert.match(output.review.first_divergence.inference, /cannot prove/i);
  assert(output.review.limitations.some((item) => item.includes("Without a reference send")));
});

test("falls back safely when phone pose analysis abstains", () => {
  const failed = attempt("failed", motion(12_000, 2_000, 9_000, 0.08));
  failed.client_pose = {
    status: "abstained",
    analyzer_version: "mediapipe-pose-lite-v1",
    model: "pose_landmarker_lite_float16",
    duration_ms: 12_000,
    limitations: ["The climber was occluded."],
    abstention: { code: "insufficient_pose", message: "Too few joints were visible.", retryable: false },
  };
  const output = createMotionGroundedReview("job_pose_abstained", {
    failed,
    reference: attempt("reference", motion(11_000, 2_000, 8_000, 0.06)),
  }, "https://sendsei.example", "2026-07-17T12:05:00.000Z");

  assert.equal(output.evidence.pipeline_version, "phone-motion-v1");
  assert.equal(validateGroundedReviewOutput(output).valid, true);
});

test("grounds pose, candidate hold zones, and 2D biomechanics without confirming contact", () => {
  const failed = attempt("failed", motion(12_000, 2_000, 9_000, 0.08));
  const reference = attempt("reference", motion(12_000, 2_000, 9_000, 0.06));
  failed.client_pose = pose(0.34);
  reference.client_pose = pose(0.38);
  const output = createMotionGroundedReview("job_pose_001", { failed, reference }, "https://sendsei.example", "2026-07-17T12:05:00.000Z");

  assert.equal(validateGroundedReviewOutput(output).valid, true);
  assert.equal(output.evidence.pipeline_version, "phone-shared-holds-v1");
  assert(output.evidence.route.holds.length > 0);
  assert(output.evidence.attempts.failed.phases.flatMap((phase) => phase.landmarks).length > 0);
  assert(output.evidence.attempts.failed.phases.flatMap((phase) => phase.metrics).some((item) => item.unit === "degrees"));
  const biomechanics = output.evidence.attempts.failed.phases.flatMap((phase) => phase.metrics);
  assert(biomechanics.some((item) => /projected mass-center travel/i.test(item.label)));
  assert(biomechanics.some((item) => /candidate support span/i.test(item.label)));
  assert(biomechanics.some((item) => /moment-arm proxy/i.test(item.label) && /not torque or force/i.test(item.description)));
  const contacts = Object.values(output.evidence.attempts).flatMap((attemptValue) => attemptValue.phases.flatMap((phase) => phase.contacts));
  assert(contacts.length > 0);
  assert(contacts.every((contact) => contact.status !== "confirmed"));
  assert.match(output.review.first_divergence.inference, /2D pose cannot establish hold contact/i);
});

test("uses a shared candidate hold prefix to surface the first contact-sequence difference", () => {
  const failed = attempt("failed", motion(12_000, 2_000, 9_000, 0.08));
  const reference = attempt("reference", motion(12_000, 2_000, 9_000, 0.06));
  failed.client_pose = contactPose(0.82);
  reference.client_pose = contactPose(0.52);

  const output = createMotionGroundedReview("job_contacts_001", { failed, reference }, "https://sendsei.example", "2026-07-17T12:05:00.000Z");

  assert.equal(validateGroundedReviewOutput(output).valid, true);
  assert.equal(output.evidence.divergence_candidates[0].id, "D-PHONE-CONTACT-1");
  assert.match(output.evidence.divergence_candidates[0].reason, /matching candidate contact/);
  assert.match(output.review.summary, /candidate hand\/foot sequence/i);
  assert.match(output.review.first_divergence.inference, /cannot confirm a physical hold contact/i);
  assert(output.evidence.route.holds.some((hold) => hold.label.startsWith("Shared")));
});

test("locks v0.2 contacts and beta planning to the confirmed route map", () => {
  const failed = attempt("failed", motion(12_000, 2_000, 9_000, 0.08));
  const reference = attempt("reference", motion(12_000, 2_000, 9_000, 0.06));
  failed.client_pose = contactPose(0.82);
  reference.client_pose = contactPose(0.52);
  const rectangle = (x, y) => [[x - .06, y - .06], [x + .06, y - .06], [x + .06, y + .06], [x - .06, y + .06]];
  const color = { display_hex: "#f1d21c", oklab: [.85, .02, .18], distance: 0 };
  const routeMap = {
    analyzer_version: "browser-route-color-v1",
    coordinate_space: "normalized_display_upright",
    target_color: { space: "oklab", value: color.oklab, display_hex: color.display_hex, tolerance: .11 },
    strict_off_color: true,
    framing: "fixed_camera_verified",
    alignment_score: .9,
    confirmed_at: "2026-07-17T12:00:00.000Z",
    holds: [
      { id: "Y-START", polygon: rectangle(.72, .55), membership: "target_color", confidence: .9, role: "start", color },
      { id: "Y-FINISH", polygon: rectangle(.52, .32), membership: "target_color", confidence: .9, role: "finish", color },
    ],
  };
  const output = createMotionGroundedReview("job_color_route", { failed, reference }, "https://sendsei.example", "2026-07-17T12:05:00.000Z", routeMap);
  assert.equal(validateGroundedReviewOutput(output).valid, true);
  assert.equal(output.contract_version, "0.2.0");
  assert.equal(output.evidence.route.holds.length, 2);
  assert.equal(output.evidence.route.color_filter.display_hex, "#f1d21c");
  assert(output.evidence.route.graph);
  const ids = new Set(output.evidence.attempts.failed.phases.flatMap((phase) => phase.contacts.map((contact) => contact.hold_id)));
  assert([...ids].every((id) => id === "Y-START" || id === "Y-FINISH"));
  assert(output.evidence.limitations.some((item) => /off-color/i.test(item)));
});
