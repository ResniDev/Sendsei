import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  validateAnalysisJob,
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

test("accepts a phone-first create-analysis request", () => {
  const validation = validateCreateAnalysisRequest({
    contract_version: "0.1.0",
    client_request_id: "phone-request-1",
    attempts: {
      failed: { attempt: "failed", asset_id: "asset-failed", capture },
      reference: { attempt: "reference", asset_id: "asset-reference", capture },
    },
    consent: { analyze_video: true, retain_video: false },
    locale: "en-US",
    time_zone: "America/La_Paz",
  });

  assert.deepEqual(validation, { valid: true, errors: [] });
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
