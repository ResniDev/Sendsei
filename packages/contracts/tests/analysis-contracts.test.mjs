import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  validateAnalysisJob,
  validateCompleteAnalysisUploadsRequest,
  validateCreateAnalysisRequest,
  validateGroundedReviewOutput,
} from "../src/analysis.ts";

const capture = {
  captured_at: "2026-07-17T16:00:00.000Z",
  source: "camera",
  device: { form_factor: "phone", platform: "android" },
  video: {
    duration_ms: 12_000,
    width_px: 1080,
    height_px: 1920,
    rotation_degrees: 0,
    frame_rate: 30,
    mime_type: "video/mp4",
    size_bytes: 8_000_000,
  },
};

const clientMotion = {
  status: "completed",
  analyzerVersion: "browser-video-evidence-v1",
  durationMs: 12_000,
  sampleCount: 12,
  sampledFrameSize: { width: 90, height: 160 },
  brightness: { mean: 0.5, minimum: 0.4, maximum: 0.6 },
  sharpness: { mean: 0.3, minimum: 0.2, maximum: 0.4 },
  movementThreshold: 0.03,
  motionTimeline: [
    { timestampMs: 500, energy: null, state: "stall" },
    { timestampMs: 2_000, energy: 0.08, state: "movement" },
  ],
  phases: [
    { phaseId: "observed_movement_01", kind: "movement", startMs: 1_000, endMs: 9_000, meanMotionEnergy: 0.08 },
  ],
  keyMoments: { firstMovementMs: 1_000, peakMotionMs: 5_000, longestStall: null },
  limitations: ["Pixel motion is not pose tracking."],
};

test("accepts a phone-first create-analysis request", () => {
  const validation = validateCreateAnalysisRequest({
    contract_version: "0.1.0",
    client_request_id: "phone-request-1",
    attempts: {
      failed: {
        attempt: "failed",
        asset_id: "asset-failed",
        capture,
        client_quality: {
          analyzer_version: "phone-frame-v1",
          analyzed_at: "2026-07-17T16:00:01.000Z",
          sample_count: 6,
          mean_brightness: 0.53,
          dark_frame_ratio: 0,
          blown_frame_ratio: 0,
          detail_score: 0.71,
          rating: "good",
          warnings: [],
        },
        client_motion: clientMotion,
      },
      reference: { attempt: "reference", asset_id: "asset-reference", capture, client_motion: clientMotion },
    },
    consent: { analyze_video: true, retain_video: false },
    locale: "en-US",
    time_zone: "America/La_Paz",
  });

  assert.deepEqual(validation, { valid: true, errors: [] });
});

test("accepts a long source only with a bounded 90-second analysis window", () => {
  const request = {
    contract_version: "0.1.0",
    client_request_id: "phone-long-source-1",
    attempts: {
      failed: { attempt: "failed", asset_id: "long-failed", capture: structuredClone(capture) },
      reference: { attempt: "reference", asset_id: "long-reference", capture: structuredClone(capture) },
    },
    consent: { analyze_video: true, retain_video: false },
  };
  request.attempts.failed.capture.video.duration_ms = 180_000;
  request.attempts.failed.capture.video.size_bytes = 180_000_000;
  request.attempts.failed.capture.analysis_window = { start_ms: 45_000, end_ms: 135_000 };
  request.attempts.reference.capture.video.duration_ms = 180_000;
  request.attempts.reference.capture.video.size_bytes = 180_000_000;
  request.attempts.reference.capture.analysis_window = { start_ms: 10_000, end_ms: 100_000 };
  assert.deepEqual(validateCreateAnalysisRequest(request), { valid: true, errors: [] });

  request.attempts.failed.capture.analysis_window.end_ms = 135_001;
  const tooLong = validateCreateAnalysisRequest(request);
  assert.equal(tooLong.valid, false);
  assert(tooLong.errors.some((error) => error.includes("analysis_window must not exceed")));
});

const routeMap = {
  analyzer_version: "browser-route-color-v1",
  coordinate_space: "normalized_display_upright",
  target_color: { space: "oklab", value: [.85, .02, .18], display_hex: "#f1d21c", tolerance: .11 },
  strict_off_color: true,
  framing: "standalone",
  confirmed_at: "2026-07-17T16:00:02.000Z",
  holds: [
    { id: "H01", polygon: [[.1, .7], [.2, .7], [.2, .8], [.1, .8]], membership: "target_color", confidence: .9, role: "start", color: { display_hex: "#f1d21c", oklab: [.85, .02, .18], distance: 0 } },
    { id: "H02", polygon: [[.6, .2], [.7, .2], [.7, .3], [.6, .3]], membership: "manual_exception", confidence: 1, role: "finish", color: { display_hex: "#dddddd", oklab: [.8, 0, 0], distance: .2 } },
  ],
};

test("requires and validates a confirmed color route for v0.2 requests", () => {
  const base = {
    contract_version: "0.2.0",
    client_request_id: "phone-route-request",
    analysis_mode: "standalone",
    attempts: { failed: { attempt: "failed", asset_id: "asset-failed", capture, client_motion: clientMotion } },
    consent: { analyze_video: true, retain_video: false },
  };
  assert.equal(validateCreateAnalysisRequest({ ...base, route_map: routeMap }).valid, true);
  const missing = validateCreateAnalysisRequest(base);
  assert.equal(missing.valid, false);
  assert(missing.errors.some((error) => error.includes("route_map")));

  const invalid = structuredClone(routeMap);
  invalid.holds[1].id = "H01";
  invalid.holds[0].polygon = [[.1, .1], [.3, .3], [.1, .3], [.3, .1]];
  const result = validateCreateAnalysisRequest({ ...base, route_map: invalid });
  assert.equal(result.valid, false);
  assert(result.errors.some((error) => error.includes("unique IDs")));
  assert(result.errors.some((error) => error.includes("self-intersect")));
});

test("requires a bounded analysis window only for long source videos", () => {
  const longCapture = structuredClone(capture);
  longCapture.video.duration_ms = 120_000;
  const request = {
    contract_version: "0.2.0",
    client_request_id: "long-source-request",
    analysis_mode: "standalone",
    attempts: { failed: { attempt: "failed", asset_id: "asset-failed", capture: longCapture, client_motion: clientMotion } },
    consent: { analyze_video: true, retain_video: false },
    route_map: routeMap,
  };

  const missing = validateCreateAnalysisRequest(request);
  assert.equal(missing.valid, false);
  assert(missing.errors.some((error) => error.includes("analysis_window is required")));

  longCapture.analysis_window = { start_ms: 10_000, end_ms: 80_000 };
  assert.equal(validateCreateAnalysisRequest(request).valid, true);
  longCapture.analysis_window.end_ms = 110_000;
  assert(validateCreateAnalysisRequest(request).errors.some((error) => error.includes("must not exceed 90000")));
});

test("rejects malformed on-device quality measurements", () => {
  const validation = validateCreateAnalysisRequest({
    contract_version: "0.1.0",
    client_request_id: "bad-quality",
    attempts: {
      failed: {
        attempt: "failed",
        asset_id: "asset-failed",
        capture,
        client_quality: {
          analyzer_version: "phone-frame-v1",
          analyzed_at: "not-a-date",
          sample_count: 0,
          mean_brightness: 1.4,
          dark_frame_ratio: 0,
          blown_frame_ratio: 0,
          detail_score: 0.5,
          rating: "perfect",
          warnings: [""],
        },
      },
      reference: { attempt: "reference", asset_id: "asset-reference", capture },
    },
    consent: { analyze_video: true, retain_video: false },
  });

  assert.equal(validation.valid, false);
  assert(validation.errors.some((error) => error.includes("analyzed_at")));
  assert(validation.errors.some((error) => error.includes("mean_brightness")));
  assert(validation.errors.some((error) => error.includes("rating")));
  assert(validation.errors.some((error) => error.includes("warnings")));
});

test("validates upload receipts against their assigned assets", () => {
  const valid = validateCompleteAnalysisUploadsRequest({
    contract_version: "0.1.0",
    client_request_id: "phone-request-1",
    asset_ids: { failed: "asset-failed", reference: "asset-reference" },
    upload_receipts: {
      failed: { asset_id: "asset-failed", size_bytes: 8_000_000, etag: "failed-etag" },
      reference: { asset_id: "asset-reference", size_bytes: 9_000_000 },
    },
  });
  assert.deepEqual(valid, { valid: true, errors: [] });

  const mismatched = validateCompleteAnalysisUploadsRequest({
    contract_version: "0.1.0",
    client_request_id: "phone-request-1",
    asset_ids: { failed: "asset-failed", reference: "asset-reference" },
    upload_receipts: {
      failed: { asset_id: "wrong-asset", size_bytes: 8_000_000 },
      reference: { asset_id: "asset-reference", size_bytes: 0 },
    },
  });
  assert.equal(mismatched.valid, false);
  assert(mismatched.errors.some((error) => error.includes("must match")));
  assert(mismatched.errors.some((error) => error.includes("size_bytes")));
});

test("rejects unknown device forms and reused assets", () => {
  const validation = validateCreateAnalysisRequest({
    contract_version: "0.1.0",
    client_request_id: "bad-request",
    attempts: {
      failed: {
        attempt: "failed",
        asset_id: "same-asset",
        capture: { ...capture, device: { form_factor: "television", platform: "other" } },
      },
      reference: { attempt: "reference", asset_id: "same-asset", capture },
    },
    consent: { analyze_video: false, retain_video: false },
  });

  assert.equal(validation.valid, false);
  assert(validation.errors.some((error) => error.includes("form_factor")));
  assert(validation.errors.some((error) => error.includes("distinct asset_id")));
  assert(validation.errors.some((error) => error.includes("analyze_video")));
});

test("enforces terminal job invariants", () => {
  const baseJob = {
    contract_version: "0.1.0",
    job_id: "job-1",
    created_at: "2026-07-17T16:00:00.000Z",
    updated_at: "2026-07-17T16:03:00.000Z",
  };

  assert.equal(validateAnalysisJob({
    ...baseJob,
    state: "succeeded",
    progress: { stage: "complete", percent: 100, updated_at: baseJob.updated_at },
    result_url: "/analysis/job-1/result",
  }).valid, true);

  const invalid = validateAnalysisJob({
    ...baseJob,
    state: "succeeded",
    progress: { stage: "detecting_pose", percent: 63, updated_at: baseJob.updated_at },
  });
  assert.equal(invalid.valid, false);
  assert(invalid.errors.some((error) => error.includes("result_url")));
  assert(invalid.errors.some((error) => error.includes("must be complete")));
});

test("rejects a review that cites evidence outside its bundle", () => {
  const output = {
    contract_version: "0.1.0",
    job_id: "job-1",
    generated_at: "2026-07-17T16:03:00.000Z",
    evidence: {
      contract_version: "0.1.0",
      attempts: {
        failed: { phases: [{ phase_id: "P1", metrics: [] }] },
        reference: { phases: [{ phase_id: "P1", metrics: [] }] },
      },
      evidence_frames: [{ frame_id: "known-frame" }],
    },
    review: {
      contract_version: "0.1.0",
      first_divergence: {
        phase_id: "P1",
        failed_frame_id: "missing-frame",
        reference_frame_id: "known-frame",
        metric_ids: [],
      },
      timeline_marks: [],
    },
  };

  const validation = validateGroundedReviewOutput(output);
  assert.equal(validation.valid, false);
  assert(validation.errors.some((error) => error.includes("Unknown frame_id: missing-frame")));
});

test("keeps the existing CvEvidence and Review fixtures compatible", async () => {
  const [evidence, review] = await Promise.all([
    readFile(new URL("../../fixtures/sample/cv_evidence.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../../fixtures/sample/review.json", import.meta.url), "utf8").then(JSON.parse),
  ]);

  const validation = validateGroundedReviewOutput({
    contract_version: "0.1.0",
    job_id: "fixture-job",
    generated_at: "2026-07-17T16:03:00.000Z",
    evidence,
    review,
  });
  assert.deepEqual(validation, { valid: true, errors: [] });
});
