import assert from "node:assert/strict";
import test from "node:test";

const { AnalysisPersistence } = await import("../lib/persistence/analysis-persistence.ts");
const { createDirectUploadTargets } = await import("../lib/persistence/direct-upload-plan.ts");
const { handleHostedIngestionRequest } = await import("../lib/persistence/hosted-ingestion.ts");
const { ANALYSIS_SCHEMA_STATEMENTS } = await import("../db/schema.ts");
const {
  validateCompleteAnalysisUploadsRequest,
  validateCreateAnalysisRequest,
} = await import("../../../packages/contracts/src/analysis.ts");

function normalized(sql) {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}

class FakeStatement {
  constructor(database, query, values = []) {
    this.database = database;
    this.query = query;
    this.values = values;
  }

  bind(...values) {
    return new FakeStatement(this.database, this.query, values);
  }

  async run() {
    const sql = normalized(this.query);
    if (sql.startsWith("insert or ignore into analysis_jobs")) {
      const [jobId, clientRequestId, contractVersion, progressMessage, retainVideo,
        locale, timeZone, requestJson, requestSha256, createdAt, updatedAt] = this.values;
      if (![...this.database.jobs.values()].some((job) => job.client_request_id === clientRequestId)) {
        this.database.jobs.set(jobId, {
          job_id: jobId,
          client_request_id: clientRequestId,
          contract_version: contractVersion,
          state: "uploading",
          progress_stage: "waiting_for_uploads",
          progress_percent: 0,
          progress_message: progressMessage,
          retain_video: retainVideo,
          locale,
          time_zone: timeZone,
          request_json: requestJson,
          request_sha256: requestSha256,
          result_object_key: null,
          error_code: null,
          error_message: null,
          error_retryable: null,
          upload_completed_at: null,
          created_at: createdAt,
          updated_at: updatedAt,
        });
      }
      return { success: true };
    }
    if (sql.startsWith("insert or ignore into analysis_client_evidence")) {
      const [jobId, attempt, evidenceJson, evidenceSha256, deleteAfter, createdAt] = this.values;
      const key = `${jobId}:${attempt}`;
      if (!this.database.evidence.has(key)) {
        this.database.evidence.set(key, {
          job_id: jobId,
          attempt,
          evidence_json: evidenceJson,
          evidence_sha256: evidenceSha256,
          delete_after: deleteAfter,
          created_at: createdAt,
          deleted_at: null,
        });
      }
      return { success: true };
    }
    if (sql.startsWith("insert or ignore into analysis_assets")) {
      const [assetId, jobId, attempt, objectKey, expectedContentType,
        expectedSizeBytes, captureJson, uploadTokenHash, uploadExpiresAt,
        clientQualityJson, retentionUntil, createdAt] = this.values;
      if (![...this.database.assets.values()].some((asset) =>
        asset.asset_id === assetId || (asset.job_id === jobId && asset.attempt === attempt))) {
        this.database.assets.set(assetId, {
          asset_id: assetId,
          job_id: jobId,
          attempt,
          object_key: objectKey,
          upload_state: "pending",
          expected_content_type: expectedContentType,
          expected_size_bytes: expectedSizeBytes,
          upload_token_hash: uploadTokenHash,
          upload_expires_at: uploadExpiresAt,
          uploaded_size_bytes: null,
          uploaded_etag: null,
          capture_json: captureJson,
          client_quality_json: clientQualityJson,
          retention_until: retentionUntil,
          created_at: createdAt,
          verified_at: null,
          deleted_at: null,
        });
      }
      return { success: true };
    }
    if (sql.startsWith("update analysis_assets set upload_token_hash = ?")) {
      const [uploadTokenHash, uploadExpiresAt, assetId, jobId] = this.values;
      const asset = this.database.assets.get(assetId);
      if (asset?.job_id === jobId && asset.upload_state === "pending") {
        Object.assign(asset, { upload_token_hash: uploadTokenHash, upload_expires_at: uploadExpiresAt });
      }
      return { success: true };
    }
    if (sql.startsWith("update analysis_assets set upload_state = 'verified'")) {
      const [size, etag, verifiedAt, assetId, jobId] = this.values;
      const asset = this.database.assets.get(assetId);
      if (asset?.job_id === jobId && asset.upload_state === "pending") {
        Object.assign(asset, {
          upload_state: "verified",
          uploaded_size_bytes: size,
          uploaded_etag: etag,
          verified_at: verifiedAt,
        });
      }
      return { success: true };
    }
    if (sql.startsWith("update analysis_jobs set state = 'queued'")) {
      const [message, completedAt, updatedAt, jobId] = this.values;
      const job = this.database.jobs.get(jobId);
      if (job?.state === "uploading") {
        Object.assign(job, {
          state: "queued",
          progress_stage: "validating_capture",
          progress_percent: 5,
          progress_message: message,
          upload_completed_at: completedAt,
          updated_at: updatedAt,
        });
      }
      return { success: true };
    }
    if (sql.startsWith("update analysis_assets set upload_state = 'deleted'")) {
      const [deletedAt, assetId] = this.values;
      const asset = this.database.assets.get(assetId);
      if (asset?.upload_state !== "deleted") Object.assign(asset, { upload_state: "deleted", deleted_at: deletedAt });
      return { success: true };
    }
    if (sql.startsWith("update analysis_client_evidence set evidence_json = 'null'")) {
      const [deletedAt, jobId, deleteBefore] = this.values;
      let changes = 0;
      for (const row of this.database.evidence.values()) {
        if (row.job_id === jobId && row.deleted_at === null && row.delete_after <= deleteBefore) {
          Object.assign(row, { evidence_json: "null", deleted_at: deletedAt });
          changes += 1;
        }
      }
      return { success: true, meta: { changes } };
    }
    if (sql.startsWith("update analysis_jobs set state = 'succeeded'")) {
      const [message, resultObjectKey, updatedAt, jobId] = this.values;
      const job = this.database.jobs.get(jobId);
      if (["queued", "processing", "reviewing"].includes(job?.state)) {
        Object.assign(job, {
          state: "succeeded",
          progress_stage: "complete",
          progress_percent: 100,
          progress_message: message,
          result_object_key: resultObjectKey,
          updated_at: updatedAt,
        });
      }
      return { success: true };
    }
    if (sql.startsWith("update analysis_jobs set state = ?, progress_stage = ?")) {
      const [state, stage, percent, message, updatedAt, jobId, maximumPercent] = this.values;
      const job = this.database.jobs.get(jobId);
      if (["queued", "processing", "reviewing"].includes(job?.state) && job.progress_percent <= maximumPercent) {
        Object.assign(job, { state, progress_stage: stage, progress_percent: percent, progress_message: message, updated_at: updatedAt });
      }
      return { success: true };
    }
    if (sql.startsWith("update analysis_jobs set state = 'failed'")) {
      const [message, code, errorMessage, retryable, updatedAt, jobId] = this.values;
      const job = this.database.jobs.get(jobId);
      if (["queued", "processing", "reviewing"].includes(job?.state)) Object.assign(job, {
        state: "failed", progress_stage: "failed", progress_message: message,
        error_code: code, error_message: errorMessage, error_retryable: retryable, updated_at: updatedAt,
      });
      return { success: true };
    }
    throw new Error(`Unhandled fake D1 statement: ${sql}`);
  }

  async first() {
    const sql = normalized(this.query);
    if (sql.includes("where client_request_id = ?")) {
      return [...this.database.jobs.values()].find((job) => job.client_request_id === this.values[0]) ?? null;
    }
    if (sql.includes("where job_id = ?")) return this.database.jobs.get(this.values[0]) ?? null;
    throw new Error(`Unhandled fake D1 query: ${sql}`);
  }

  async all() {
    const sql = normalized(this.query);
    if (sql.includes("from analysis_assets where job_id = ?")) {
      return {
        results: [...this.database.assets.values()]
          .filter((asset) => asset.job_id === this.values[0])
          .sort((left, right) => left.attempt.localeCompare(right.attempt)),
      };
    }
    if (sql.includes("from analysis_client_evidence")) {
      return {
        results: [...this.database.evidence.values()]
          .filter((row) => row.job_id === this.values[0] && row.deleted_at === null)
          .sort((left, right) => left.attempt.localeCompare(right.attempt)),
      };
    }
    throw new Error(`Unhandled fake D1 query: ${sql}`);
  }
}

class FakeD1 {
  jobs = new Map();
  assets = new Map();
  evidence = new Map();

  prepare(query) {
    return new FakeStatement(this, query);
  }

  async batch(statements) {
    return Promise.all(statements.map((statement) => statement.run()));
  }
}

class FakeR2 {
  objects = new Map();
  deleted = [];

  async head(key) {
    return this.objects.get(key) ?? null;
  }

  async put(key, value, options) {
    const bytes = new Uint8Array(await new Response(value).arrayBuffer());
    const etag = `etag-${key}`;
    const object = {
      size: bytes.byteLength,
      etag,
      httpEtag: `"${etag}"`,
      httpMetadata: options.httpMetadata,
      customMetadata: options.customMetadata,
      bytes,
    };
    this.objects.set(key, object);
    return object;
  }

  async get(key, options) {
    const object = this.objects.get(key);
    if (!object) return null;
    const bytes = options?.range
      ? object.bytes.slice(options.range.offset, options.range.offset + options.range.length)
      : object.bytes;
    return { ...object, body: new Response(bytes).body };
  }

  async delete(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    this.deleted.push(...list);
    list.forEach((key) => this.objects.delete(key));
  }
}

class FakeMultipartR2 extends FakeR2 {
  multipartCreates = 0;
  multipartCompletes = 0;
  multipartAborts = 0;

  async createMultipartUpload(key) {
    this.multipartCreates += 1;
    return this.#upload(key, `upload-${this.multipartCreates}`);
  }

  resumeMultipartUpload(key, uploadId) {
    return this.#upload(key, uploadId);
  }

  #upload(key, uploadId) {
    return {
      key,
      uploadId,
      uploadPart: async (partNumber) => ({ partNumber, etag: `part-${partNumber}` }),
      complete: async () => {
        this.multipartCompletes += 1;
        return { size: 0, etag: "multipart" };
      },
      abort: async () => { this.multipartAborts += 1; },
    };
  }
}

function fixture(overrides = {}) {
  const poseEvidence = {
    status: "completed",
    analyzer_version: "mediapipe-pose-lite-v1",
    frames: [{ time_ms: 0, points: [[0.5, 0.5, 0.9]] }],
  };
  return {
    jobId: "job_phone_001",
    clientRequestId: "request_phone_001",
    contractVersion: "0.1.0",
    retainVideo: false,
    locale: "en-US",
    timeZone: "America/La_Paz",
    request: { consent: { analyze_video: true, retain_video: false } },
    requestHash: "request-hash-001",
    poseEvidence: {
      failed: { evidence: poseEvidence, evidenceHash: "pose-hash-failed" },
      reference: { evidence: poseEvidence, evidenceHash: "pose-hash-reference" },
    },
    evidenceDeleteAfter: "2026-07-19T12:00:00.000Z",
    assets: {
      failed: {
        assetId: "asset_failed_001",
        attempt: "failed",
        objectKey: "analysis/job_phone_001/failed.mp4",
        expectedContentType: "video/mp4",
        expectedSizeBytes: 12,
        uploadTokenHash: "failed-token-hash",
        uploadExpiresAt: "2026-07-17T12:15:00.000Z",
        capture: { source: "camera" },
      },
      reference: {
        assetId: "asset_reference_001",
        attempt: "reference",
        objectKey: "analysis/job_phone_001/reference.mp4",
        expectedContentType: "video/mp4",
        expectedSizeBytes: 14,
        uploadTokenHash: "reference-token-hash",
        uploadExpiresAt: "2026-07-17T12:15:00.000Z",
        capture: { source: "library" },
      },
    },
    now: "2026-07-17T12:00:00.000Z",
    retentionUntil: "2026-07-19T12:00:00.000Z",
    ...overrides,
  };
}

test("schema bootstrap keeps every D1 statement isolated", () => {
  assert.equal(ANALYSIS_SCHEMA_STATEMENTS.length, 7);
  for (const statement of ANALYSIS_SCHEMA_STATEMENTS) {
    assert.equal(statement.trim().split(";").filter(Boolean).length, 1);
  }
});

function hostedCreatePayload() {
  const landmarkNames = [
    "nose", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_hip", "right_hip", "left_knee", "right_knee",
    "left_ankle", "right_ankle", "left_heel", "right_heel", "left_foot_index", "right_foot_index",
  ];
  const pose = () => ({
    status: "completed",
    analyzer_version: "mediapipe-pose-lite-v1",
    model: "pose_landmarker_lite_float16",
    coordinate_space: "normalized_display_upright",
    source_size: { width_px: 1080, height_px: 1920 },
    duration_ms: 12_000,
    requested_sample_count: 6,
    usable_frame_count: 6,
    coverage: 1,
    landmark_names: landmarkNames,
    frames: Array.from({ length: 6 }, (_, index) => ({
      time_ms: index * 2_000,
      points: landmarkNames.map(() => [0.5, 0.5, 0.9]),
    })),
    limitations: ["Advisory phone landmarks require server revalidation."],
  });
  const motion = () => ({
    status: "completed",
    analyzerVersion: "browser-video-evidence-v1",
    durationMs: 12_000,
    sampleCount: 18,
    sampledFrameSize: { width: 90, height: 160 },
    brightness: { mean: 0.5, minimum: 0.4, maximum: 0.6 },
    sharpness: { mean: 0.3, minimum: 0.2, maximum: 0.4 },
    movementThreshold: 0.03,
    motionTimeline: [
      { timestampMs: 500, energy: null, state: "stall" },
      { timestampMs: 2_000, energy: 0.08, state: "movement" },
      { timestampMs: 9_000, energy: 0.09, state: "movement" },
      { timestampMs: 11_500, energy: 0.01, state: "stall" },
    ],
    phases: [
      { phaseId: "observed_stall_01", kind: "stall", startMs: 0, endMs: 2_000, meanMotionEnergy: 0.01 },
      { phaseId: "observed_movement_01", kind: "movement", startMs: 2_000, endMs: 9_000, meanMotionEnergy: 0.08 },
      { phaseId: "observed_stall_02", kind: "stall", startMs: 9_000, endMs: 12_000, meanMotionEnergy: 0.01 },
    ],
    keyMoments: { firstMovementMs: 2_000, peakMotionMs: 8_500, longestStall: { startMs: 9_000, endMs: 12_000 } },
    limitations: ["Pixel motion is not pose tracking."],
  });
  const capture = (sizeBytes) => ({
    captured_at: "2026-07-17T12:00:00.000Z",
    source: "camera",
    device: { form_factor: "phone", platform: "android" },
    video: {
      duration_ms: 12_000,
      width_px: 1080,
      height_px: 1920,
      rotation_degrees: 0,
      mime_type: "video/mp4",
      size_bytes: sizeBytes,
    },
  });
  return {
    contract_version: "0.2.0",
    client_request_id: "request_hosted_001",
    attempts: {
      failed: { attempt: "failed", asset_id: "asset_hosted_failed", capture: capture(12), client_motion: motion(), client_pose: pose() },
      reference: { attempt: "reference", asset_id: "asset_hosted_reference", capture: capture(14), client_motion: motion(), client_pose: pose() },
    },
    route_map: {
      analyzer_version: "browser-route-color-v1",
      coordinate_space: "normalized_display_upright",
      target_color: { space: "oklab", value: [.85, .02, .18], display_hex: "#f1d21c", tolerance: .11 },
      strict_off_color: true,
      framing: "fixed_camera_verified",
      alignment_score: .9,
      confirmed_at: "2026-07-17T12:00:00.000Z",
      holds: [
        { id: "H01", polygon: [[.42, .42], [.58, .42], [.58, .58], [.42, .58]], membership: "target_color", confidence: .9, role: "start", color: { display_hex: "#f1d21c", oklab: [.85, .02, .18], distance: 0 } },
        { id: "H02", polygon: [[.4, .15], [.6, .15], [.6, .3], [.4, .3]], membership: "target_color", confidence: .9, role: "finish", color: { display_hex: "#f1d21c", oklab: [.85, .02, .18], distance: 0 } },
      ],
    },
    consent: { analyze_video: true, retain_video: false },
    locale: "en-US",
    time_zone: "America/La_Paz",
  };
}

test("hosted ingestion creates, streams, verifies, and exposes a durable grounded review", async () => {
  const db = new FakeD1();
  const uploads = new FakeR2();
  const bindings = { DB: db, UPLOADS: uploads };
  const persistence = new AnalysisPersistence(db, uploads);
  const now = () => new Date("2026-07-17T12:00:00.000Z");
  const issuedTokens = ["a".repeat(64), "b".repeat(64)];
  let tokenIndex = 0;
  const createdResponse = await handleHostedIngestionRequest(new Request("https://sendsei.example/api/analysis/jobs", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "request_hosted_001" },
    body: JSON.stringify(hostedCreatePayload()),
  }), bindings, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
    token: () => issuedTokens[tokenIndex++],
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.equal(created.state, "uploading");
  assert.match(created.job_id, /^job_[a-f0-9]{32}$/);
  const storedRequest = JSON.parse(db.jobs.get(created.job_id).request_json);
  assert.equal(storedRequest.attempts.failed.client_pose, undefined);
  assert.equal(storedRequest.attempts.reference.client_pose, undefined);
  assert.equal(storedRequest.route_map.holds.length, 2);
  assert.match(db.jobs.get(created.job_id).request_sha256, /^[a-f0-9]{64}$/);
  const storedPose = await persistence.loadPoseEvidence(created.job_id);
  assert.equal(storedPose.failed.evidence.status, "completed");
  assert.match(storedPose.failed.evidenceHash, /^[a-f0-9]{64}$/);

  const changedPayload = hostedCreatePayload();
  changedPayload.attempts.failed.client_pose.frames[0].points[0][0] = 0.6;
  const conflictResponse = await handleHostedIngestionRequest(new Request("https://sendsei.example/api/analysis/jobs", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "request_hosted_001" },
    body: JSON.stringify(changedPayload),
  }), bindings, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
    token: () => "c".repeat(64),
  });
  assert.equal(conflictResponse.status, 409);
  assert.equal((await conflictResponse.json()).error.code, "idempotency_conflict");

  const clipBytes = { failed: new Uint8Array(12), reference: new Uint8Array(14) };
  const rejectedUpload = await handleHostedIngestionRequest(new Request(created.upload_targets.failed.upload_url, {
    method: "PUT",
    headers: { ...created.upload_targets.failed.headers, "x-sendsei-upload-token": "wrong-token" },
    body: clipBytes.failed,
  }), bindings, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
  });
  assert.equal(rejectedUpload.status, 403);
  assert.equal(uploads.objects.size, 0);

  const receipts = {};
  for (const attempt of ["failed", "reference"]) {
    const target = created.upload_targets[attempt];
    const response = await handleHostedIngestionRequest(new Request(target.upload_url, {
      method: "PUT",
      headers: target.headers,
      body: clipBytes[attempt],
    }), bindings, {
      persistence,
      validateCreate: validateCreateAnalysisRequest,
      validateComplete: validateCompleteAnalysisUploadsRequest,
      now,
    });
    assert.equal(response.status, 204);
    receipts[attempt] = {
      asset_id: target.asset_id,
      size_bytes: clipBytes[attempt].byteLength,
      etag: response.headers.get("etag"),
    };
  }

  const completeResponse = await handleHostedIngestionRequest(new Request(
    `https://sendsei.example/api/analysis/jobs/${created.job_id}/uploads-complete`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contract_version: "0.2.0",
        client_request_id: "request_hosted_001",
        asset_ids: {
          failed: created.upload_targets.failed.asset_id,
          reference: created.upload_targets.reference.asset_id,
        },
        upload_receipts: receipts,
      }),
    },
  ), bindings, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
  });
  assert.equal(completeResponse.status, 200);
  const completed = await completeResponse.json();
  assert.equal(completed.state, "succeeded");
  assert.equal(completed.progress.stage, "complete");

  const statusResponse = await handleHostedIngestionRequest(new Request(
    `https://sendsei.example/api/analysis/jobs/${created.job_id}`,
  ), bindings, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
  });
  assert.equal(statusResponse.status, 200);
  assert.equal((await statusResponse.json()).progress.stage, "complete");

  const resultResponse = await handleHostedIngestionRequest(new Request(
    `https://sendsei.example/api/analysis/jobs/${created.job_id}/result`,
  ), bindings, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
  });
  assert.equal(resultResponse.status, 200);
  const result = await resultResponse.json();
  assert.equal(result.job_id, created.job_id);
  assert.equal(result.contract_version, "0.2.0");
  assert.equal(result.evidence.pipeline_version, "phone-color-route-comparison-v2");
  assert.equal(result.evidence.route.holds.length, 2);
  assert.equal(result.evidence.route.color_filter.display_hex, "#f1d21c");
  assert(result.evidence.attempts.failed.phases.flatMap((phase) => phase.landmarks).length > 0);

  const rangeResponse = await handleHostedIngestionRequest(new Request(
    `https://sendsei.example/api/analysis/jobs/${created.job_id}/videos/failed`,
    { headers: { range: "bytes=2-5" } },
  ), bindings, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
  });
  assert.equal(rangeResponse.status, 206);
  assert.equal(rangeResponse.headers.get("content-range"), "bytes 2-5/12");
  assert.equal((await rangeResponse.arrayBuffer()).byteLength, 4);
});

test("multipart ingestion rejects unbounded chunks and incomplete part manifests", async () => {
  const db = new FakeD1();
  const uploads = new FakeMultipartR2();
  const bindings = { DB: db, UPLOADS: uploads };
  const persistence = new AnalysisPersistence(db, uploads);
  const now = () => new Date("2026-07-17T12:00:00.000Z");
  const payload = hostedCreatePayload();
  payload.client_request_id = "request_multipart_001";
  payload.analysis_mode = "standalone";
  payload.attempts.failed.capture.video.size_bytes = 100 * 1024 * 1024 + 1;
  delete payload.attempts.reference;
  const services = {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
    token: () => "m".repeat(64),
  };

  const createdResponse = await handleHostedIngestionRequest(new Request("https://sendsei.example/api/analysis/jobs", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": payload.client_request_id },
    body: JSON.stringify(payload),
  }), bindings, services);
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  const target = created.upload_targets.failed;
  assert.equal(target.chunk_size_bytes, 8 * 1024 * 1024);
  assert.equal(uploads.multipartCreates, 1);

  const missingLength = await handleHostedIngestionRequest(new Request(`${target.upload_url}&part_number=1`, {
    method: "PUT",
    headers: target.headers,
    body: new Uint8Array(1),
  }), bindings, services);
  assert.equal(missingLength.status, 400);
  assert.equal((await missingLength.json()).error.code, "size_mismatch");

  const duplicateParts = Array.from({ length: 13 }, () => ({ partNumber: 1, etag: "duplicate" }));
  const incomplete = await handleHostedIngestionRequest(new Request(target.upload_url, {
    method: "POST",
    headers: { ...target.headers, "content-type": "application/json" },
    body: JSON.stringify({ parts: duplicateParts }),
  }), bindings, services);
  assert.equal(incomplete.status, 400);
  assert.equal((await incomplete.json()).error.code, "invalid_request");
  assert.equal(uploads.multipartCompletes, 0);
});

test("job creation is idempotent by client request and persists two upload assets", async () => {
  const db = new FakeD1();
  const store = new AnalysisPersistence(db, new FakeR2());
  const first = await store.createJob(fixture());
  const repeated = await store.createJob(fixture({ jobId: "job_phone_retry", assets: {
    ...fixture().assets,
    failed: { ...fixture().assets.failed, assetId: "asset_retry_failed" },
    reference: { ...fixture().assets.reference, assetId: "asset_retry_reference" },
  } }));

  assert.equal(first.job.state, "uploading");
  assert.equal(first.assets.failed.upload_state, "pending");
  assert.equal(repeated.job.job_id, first.job.job_id);
  assert.equal(db.jobs.size, 1);
  assert.equal(db.assets.size, 2);
  assert.equal(db.evidence.size, 2);
});

test("idempotent creation rejects materially different request or pose evidence", async () => {
  const db = new FakeD1();
  const store = new AnalysisPersistence(db, new FakeR2());
  await store.createJob(fixture());
  await assert.rejects(
    () => store.createJob(fixture({ jobId: "job_phone_retry", requestHash: "different-request-hash" })),
    /analysis_idempotency_conflict/,
  );
  assert.equal(db.jobs.size, 1);
  assert.equal(db.evidence.size, 2);
});

test("upload completion verifies R2 bytes before queueing durable analysis", async () => {
  const db = new FakeD1();
  const r2 = new FakeR2();
  const input = fixture();
  const store = new AnalysisPersistence(db, r2);
  await store.createJob(input);
  r2.objects.set(input.assets.failed.objectKey, { size: 12, etag: "failed-etag", httpMetadata: { contentType: "video/mp4" } });
  r2.objects.set(input.assets.reference.objectKey, { size: 14, etag: "reference-etag", httpMetadata: { contentType: "video/mp4" } });

  const queued = await store.completeUploads(input.jobId, {
    failed: { assetId: input.assets.failed.assetId, sizeBytes: 12, etag: '"failed-etag"' },
    reference: { assetId: input.assets.reference.assetId, sizeBytes: 14, etag: "reference-etag" },
  }, "2026-07-17T12:02:00.000Z");

  assert.equal(queued.job.state, "queued");
  assert.equal(queued.job.progress_stage, "validating_capture");
  assert.equal(queued.assets.failed.upload_state, "verified");
  assert.equal(queued.assets.reference.uploaded_size_bytes, 14);
});

test("direct-upload plans sign the persisted R2 keys and exact media metadata", async () => {
  const db = new FakeD1();
  const persisted = await new AnalysisPersistence(db, new FakeR2()).createJob(fixture());
  const signedInputs = [];
  const expiresAt = "2026-07-17T12:05:00.000Z";
  const targets = await createDirectUploadTargets(persisted.assets, {
    async signPut(input) {
      signedInputs.push(input);
      return { url: `https://uploads.example/${input.objectKey}`, headers: { "Content-Type": input.contentType } };
    },
  }, expiresAt);

  assert.equal(targets.failed.method, "PUT");
  assert.equal(targets.reference.asset_id, fixture().assets.reference.assetId);
  assert.equal(targets.failed.expires_at, expiresAt);
  assert.deepEqual(signedInputs.map((input) => input.sizeBytes).sort((a, b) => a - b), [12, 14]);
  assert.ok(signedInputs.every((input) => input.contentType === "video/mp4"));
});

test("worker callbacks require authentication, advance monotonically, and publish one result", async () => {
  const db = new FakeD1();
  const r2 = new FakeR2();
  const persistence = new AnalysisPersistence(db, r2);
  const input = fixture();
  await persistence.createJob(input);
  r2.objects.set(input.assets.failed.objectKey, { size: 12, etag: "failed", httpMetadata: { contentType: "video/mp4" } });
  r2.objects.set(input.assets.reference.objectKey, { size: 14, etag: "reference", httpMetadata: { contentType: "video/mp4" } });
  await persistence.completeUploads(input.jobId, {
    failed: { assetId: input.assets.failed.assetId, sizeBytes: 12 },
    reference: { assetId: input.assets.reference.assetId, sizeBytes: 14 },
  }, "2026-07-17T12:01:00.000Z");
  const services = {
    persistence, validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now: () => new Date("2026-07-17T12:02:00.000Z"),
    authoritativeCv: { enabled: true, callbackToken: "worker-secret" },
  };
  const eventUrl = `https://sendsei.example/api/internal/analysis/jobs/${input.jobId}/events`;
  const unauthorized = await handleHostedIngestionRequest(new Request(eventUrl, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, job_id: input.jobId, state: "processing", stage: "detecting_pose", percent: 40 }),
  }), { DB: db, UPLOADS: r2 }, services);
  assert.equal(unauthorized.status, 401);
  const progress = await handleHostedIngestionRequest(new Request(eventUrl, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer worker-secret" },
    body: JSON.stringify({ version: 1, job_id: input.jobId, state: "processing", stage: "detecting_pose", percent: 40 }),
  }), { DB: db, UPLOADS: r2 }, services);
  assert.equal(progress.status, 200);
  assert.equal((await progress.json()).progress.percent, 40);
  const resultKey = `derived/${input.jobId}/result.json`;
  await r2.put(resultKey, JSON.stringify({ job_id: input.jobId }), { httpMetadata: { contentType: "application/json" }, customMetadata: {} });
  const completed = await handleHostedIngestionRequest(new Request(eventUrl, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer worker-secret" },
    body: JSON.stringify({ version: 1, job_id: input.jobId, state: "succeeded", stage: "complete", percent: 100, result: {
      evidence_key: resultKey, normalized_video_keys: { failed: "derived/f.mp4", reference: "derived/r.mp4" },
      frame_prefix: `derived/${input.jobId}/frames`, evidence_hash: `sha256:${"a".repeat(64)}`, pipeline_version: "cv-0.2.0",
    } }),
  }), { DB: db, UPLOADS: r2 }, services);
  assert.equal(completed.status, 200);
  assert.equal((await completed.json()).state, "succeeded");
});

test("a mismatched R2 object never queues the job", async () => {
  const db = new FakeD1();
  const r2 = new FakeR2();
  const input = fixture();
  const store = new AnalysisPersistence(db, r2);
  await store.createJob(input);
  r2.objects.set(input.assets.failed.objectKey, { size: 11, etag: "wrong", httpMetadata: { contentType: "video/mp4" } });
  r2.objects.set(input.assets.reference.objectKey, { size: 14, etag: "reference-etag", httpMetadata: { contentType: "video/mp4" } });

  await assert.rejects(() => store.completeUploads(input.jobId, {
    failed: { assetId: input.assets.failed.assetId, sizeBytes: 12 },
    reference: { assetId: input.assets.reference.assetId, sizeBytes: 14 },
  }, "2026-07-17T12:02:00.000Z"), /analysis_failed_size_mismatch/);
  assert.equal((await store.getJob(input.jobId)).job.state, "uploading");
});

test("expired videos and pose evidence are redacted together", async () => {
  const db = new FakeD1();
  const r2 = new FakeR2();
  const input = fixture({
    retentionUntil: "2026-07-17T12:01:00.000Z",
    evidenceDeleteAfter: "2026-07-17T12:01:00.000Z",
  });
  const store = new AnalysisPersistence(db, r2);
  await store.createJob(input);
  r2.objects.set(input.assets.failed.objectKey, { size: 12, etag: "failed" });
  r2.objects.set(input.assets.reference.objectKey, { size: 14, etag: "reference" });

  const deleted = await store.deleteExpiredMedia(input.jobId, "2026-07-17T12:02:00.000Z");

  assert.equal(deleted, 2);
  assert.deepEqual(r2.deleted.sort(), [input.assets.failed.objectKey, input.assets.reference.objectKey].sort());
  assert.equal((await store.getJob(input.jobId)).assets.failed.upload_state, "deleted");
  assert.deepEqual(await store.loadPoseEvidence(input.jobId), {});
  const redacted = db.evidence.get(`${input.jobId}:failed`);
  assert.equal(redacted.evidence_json, "null");
  assert.equal(redacted.evidence_sha256, "pose-hash-failed");
  assert.equal(redacted.deleted_at, "2026-07-17T12:02:00.000Z");
});

test("an expired review video is denied and cleaned up on access", async () => {
  const db = new FakeD1();
  const r2 = new FakeR2();
  const input = fixture({
    retentionUntil: "2026-07-17T12:01:00.000Z",
    evidenceDeleteAfter: "2026-07-17T12:01:00.000Z",
  });
  const persistence = new AnalysisPersistence(db, r2);
  await persistence.createJob(input);
  Object.assign(db.jobs.get(input.jobId), { state: "succeeded", result_object_key: "analysis/result.json" });
  for (const asset of db.assets.values()) asset.upload_state = "verified";
  r2.objects.set(input.assets.failed.objectKey, {
    size: 12,
    etag: "failed",
    httpMetadata: { contentType: "video/mp4" },
    bytes: new Uint8Array(12),
  });

  const response = await handleHostedIngestionRequest(new Request(
    `https://sendsei.example/api/analysis/jobs/${input.jobId}/videos/failed`,
  ), { DB: db, UPLOADS: r2 }, {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now: () => new Date("2026-07-17T12:02:00.000Z"),
  });

  assert.equal(response.status, 410);
  assert.equal((await response.json()).error.code, "video_unavailable");
  assert(r2.deleted.includes(input.assets.failed.objectKey));
  assert.equal(db.assets.get(input.assets.failed.assetId).upload_state, "deleted");
});

test("hosted ingestion stores one video and returns a standalone game review", async () => {
  const db = new FakeD1();
  const uploads = new FakeR2();
  const bindings = { DB: db, UPLOADS: uploads };
  const persistence = new AnalysisPersistence(db, uploads);
  const now = () => new Date("2026-07-17T12:00:00.000Z");
  const payload = hostedCreatePayload();
  payload.client_request_id = "request_standalone_001";
  payload.analysis_mode = "standalone";
  delete payload.attempts.reference;

  const services = {
    persistence,
    validateCreate: validateCreateAnalysisRequest,
    validateComplete: validateCompleteAnalysisUploadsRequest,
    now,
    token: () => "s".repeat(64),
  };
  const createResponse = await handleHostedIngestionRequest(new Request("https://sendsei.example/api/analysis/jobs", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": payload.client_request_id },
    body: JSON.stringify(payload),
  }), bindings, services);
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();
  assert.equal(created.analysis_mode, "standalone");
  assert.equal(created.upload_targets.reference, undefined);

  const bytes = new Uint8Array(12);
  const uploadResponse = await handleHostedIngestionRequest(new Request(created.upload_targets.failed.upload_url, {
    method: "PUT",
    headers: created.upload_targets.failed.headers,
    body: bytes,
  }), bindings, services);
  assert.equal(uploadResponse.status, 204);
  const receipt = {
    asset_id: created.upload_targets.failed.asset_id,
    size_bytes: bytes.byteLength,
    etag: uploadResponse.headers.get("etag"),
  };
  const completeResponse = await handleHostedIngestionRequest(new Request(`https://sendsei.example/api/analysis/jobs/${created.job_id}/uploads-complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contract_version: "0.1.0",
      client_request_id: payload.client_request_id,
      asset_ids: { failed: receipt.asset_id },
      upload_receipts: { failed: receipt },
    }),
  }), bindings, services);
  assert.equal(completeResponse.status, 200);

  const resultResponse = await handleHostedIngestionRequest(new Request(`https://sendsei.example/api/analysis/jobs/${created.job_id}/result`), bindings, services);
  assert.equal(resultResponse.status, 200);
  const result = await resultResponse.json();
  assert.equal(result.review.analysis_mode, "standalone");
  assert.equal(result.evidence.attempts.reference, undefined);
  assert.equal(db.assets.size, 1);
});
