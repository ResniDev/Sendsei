import assert from "node:assert/strict";
import test from "node:test";

const { AnalysisPersistence } = await import("../lib/persistence/analysis-persistence.ts");
const { createDirectUploadTargets } = await import("../lib/persistence/direct-upload-plan.ts");
const { ANALYSIS_SCHEMA_STATEMENTS } = await import("../db/schema.ts");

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
        locale, timeZone, requestJson, createdAt, updatedAt] = this.values;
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
    if (sql.startsWith("insert or ignore into analysis_assets")) {
      const [assetId, jobId, attempt, objectKey, expectedContentType,
        expectedSizeBytes, captureJson, clientQualityJson, retentionUntil, createdAt] = this.values;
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
    throw new Error(`Unhandled fake D1 query: ${sql}`);
  }
}

class FakeD1 {
  jobs = new Map();
  assets = new Map();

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

  async delete(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    this.deleted.push(...list);
    list.forEach((key) => this.objects.delete(key));
  }
}

function fixture(overrides = {}) {
  return {
    jobId: "job_phone_001",
    clientRequestId: "request_phone_001",
    contractVersion: "0.1.0",
    retainVideo: false,
    locale: "en-US",
    timeZone: "America/La_Paz",
    request: { consent: { analyze_video: true, retain_video: false } },
    assets: {
      failed: {
        assetId: "asset_failed_001",
        attempt: "failed",
        objectKey: "analysis/job_phone_001/failed.mp4",
        expectedContentType: "video/mp4",
        expectedSizeBytes: 12,
        capture: { source: "camera" },
      },
      reference: {
        assetId: "asset_reference_001",
        attempt: "reference",
        objectKey: "analysis/job_phone_001/reference.mp4",
        expectedContentType: "video/mp4",
        expectedSizeBytes: 14,
        capture: { source: "library" },
      },
    },
    now: "2026-07-17T12:00:00.000Z",
    retentionUntil: "2026-07-19T12:00:00.000Z",
    ...overrides,
  };
}

test("schema bootstrap keeps every D1 statement isolated", () => {
  assert.equal(ANALYSIS_SCHEMA_STATEMENTS.length, 5);
  for (const statement of ANALYSIS_SCHEMA_STATEMENTS) {
    assert.equal(statement.trim().split(";").filter(Boolean).length, 1);
  }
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

test("expired videos are removed from R2 and marked deleted in D1", async () => {
  const db = new FakeD1();
  const r2 = new FakeR2();
  const input = fixture({ retentionUntil: "2026-07-17T12:01:00.000Z" });
  const store = new AnalysisPersistence(db, r2);
  await store.createJob(input);
  r2.objects.set(input.assets.failed.objectKey, { size: 12, etag: "failed" });
  r2.objects.set(input.assets.reference.objectKey, { size: 14, etag: "reference" });

  const deleted = await store.deleteExpiredMedia(input.jobId, "2026-07-17T12:02:00.000Z");

  assert.equal(deleted, 2);
  assert.deepEqual(r2.deleted.sort(), [input.assets.failed.objectKey, input.assets.reference.objectKey].sort());
  assert.equal((await store.getJob(input.jobId)).assets.failed.upload_state, "deleted");
});
