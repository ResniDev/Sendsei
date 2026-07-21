export type AttemptKind = "failed" | "reference";

interface D1ResultLike {
  success: boolean;
  meta?: { changes?: number };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<D1ResultLike>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<D1ResultLike[]>;
}

export interface R2HeadLike {
  size: number;
  etag: string;
  httpMetadata?: { contentType?: string };
}

export interface R2BucketLike {
  head(key: string): Promise<R2HeadLike | null>;
  delete(keys: string | string[]): Promise<void>;
}

export interface PersistedAssetInput {
  assetId: string;
  attempt: AttemptKind;
  objectKey: string;
  expectedContentType: string;
  expectedSizeBytes: number;
  uploadTokenHash: string;
  uploadExpiresAt: string;
  capture: unknown;
  clientQuality?: unknown;
}

export interface CreatePersistedJobInput {
  jobId: string;
  clientRequestId: string;
  contractVersion: string;
  retainVideo: boolean;
  locale?: string;
  timeZone?: string;
  request: unknown;
  requestHash: string;
  poseEvidence?: Partial<Record<AttemptKind, {
    evidence: unknown;
    evidenceHash: string;
  }>>;
  evidenceDeleteAfter: string;
  assets: { failed: PersistedAssetInput; reference?: PersistedAssetInput };
  now: string;
  retentionUntil: string;
}

export interface AnalysisJobRow {
  job_id: string;
  client_request_id: string;
  contract_version: string;
  state: "uploading" | "queued" | "processing" | "reviewing" | "succeeded" | "failed";
  progress_stage: string;
  progress_percent: number;
  progress_message: string | null;
  retain_video: number;
  locale: string | null;
  time_zone: string | null;
  request_json: string;
  request_sha256: string;
  result_object_key: string | null;
  error_code: string | null;
  error_message: string | null;
  error_retryable: number | null;
  upload_completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AnalysisClientEvidenceRow {
  job_id: string;
  attempt: AttemptKind;
  evidence_json: string;
  evidence_sha256: string;
  delete_after: string;
  created_at: string;
  deleted_at: string | null;
}

export interface LoadedPoseEvidence {
  evidence: unknown;
  evidenceHash: string;
  deleteAfter: string;
}

export interface AnalysisAssetRow {
  asset_id: string;
  job_id: string;
  attempt: AttemptKind;
  object_key: string;
  upload_state: "pending" | "verified" | "deleted";
  expected_content_type: string;
  expected_size_bytes: number;
  upload_token_hash: string;
  upload_expires_at: string;
  uploaded_size_bytes: number | null;
  uploaded_etag: string | null;
  capture_json: string;
  client_quality_json: string | null;
  retention_until: string;
  created_at: string;
  verified_at: string | null;
  deleted_at: string | null;
}

export interface PersistedJob {
  job: AnalysisJobRow;
  assets: { failed: AnalysisAssetRow; reference?: AnalysisAssetRow };
}

export interface UploadReceiptInput {
  assetId: string;
  sizeBytes: number;
  etag?: string;
}

const SELECT_JOB_BY_REQUEST = `
  SELECT * FROM analysis_jobs WHERE client_request_id = ? LIMIT 1
`;

const SELECT_JOB_BY_ID = `
  SELECT * FROM analysis_jobs WHERE job_id = ? LIMIT 1
`;

const SELECT_ASSETS_BY_JOB = `
  SELECT * FROM analysis_assets WHERE job_id = ? ORDER BY attempt
`;

const SELECT_ACTIVE_CLIENT_EVIDENCE = `
  SELECT * FROM analysis_client_evidence
  WHERE job_id = ? AND deleted_at IS NULL
  ORDER BY attempt
`;

const INSERT_JOB = `
  INSERT OR IGNORE INTO analysis_jobs (
    job_id, client_request_id, contract_version, state, progress_stage,
    progress_percent, progress_message, retain_video, locale, time_zone,
    request_json, request_sha256, created_at, updated_at
  ) VALUES (?, ?, ?, 'uploading', 'waiting_for_uploads', 0, ?, ?, ?, ?, ?, ?, ?, ?)
`;

const INSERT_ASSET = `
  INSERT OR IGNORE INTO analysis_assets (
    asset_id, job_id, attempt, object_key, upload_state,
    expected_content_type, expected_size_bytes, capture_json,
    upload_token_hash, upload_expires_at, client_quality_json,
    retention_until, created_at
  ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
`;

const VERIFY_ASSET = `
  UPDATE analysis_assets
  SET upload_state = 'verified', uploaded_size_bytes = ?, uploaded_etag = ?, verified_at = ?
  WHERE asset_id = ? AND job_id = ? AND upload_state = 'pending'
`;

const INSERT_CLIENT_EVIDENCE = `
  INSERT OR IGNORE INTO analysis_client_evidence (
    job_id, attempt, evidence_json, evidence_sha256,
    delete_after, created_at, deleted_at
  ) VALUES (?, ?, ?, ?, ?, ?, NULL)
`;

const REDACT_EXPIRED_CLIENT_EVIDENCE = `
  UPDATE analysis_client_evidence
  SET evidence_json = 'null', deleted_at = ?
  WHERE job_id = ? AND deleted_at IS NULL AND delete_after <= ?
`;

const REFRESH_UPLOAD_AUTHORIZATION = `
  UPDATE analysis_assets
  SET upload_token_hash = ?, upload_expires_at = ?
  WHERE asset_id = ? AND job_id = ? AND upload_state = 'pending'
`;

const QUEUE_JOB = `
  UPDATE analysis_jobs
  SET state = 'queued', progress_stage = 'validating_capture', progress_percent = 5,
      progress_message = ?, upload_completed_at = ?, updated_at = ?
  WHERE job_id = ? AND state = 'uploading'
`;

const MARK_ASSET_DELETED = `
  UPDATE analysis_assets
  SET upload_state = 'deleted', deleted_at = ?
  WHERE asset_id = ? AND upload_state != 'deleted'
`;

const SUCCEED_JOB = `
  UPDATE analysis_jobs
  SET state = 'succeeded', progress_stage = 'complete', progress_percent = 100,
      progress_message = ?, result_object_key = ?, updated_at = ?
  WHERE job_id = ? AND state IN ('queued', 'processing', 'reviewing')
`;

const UPDATE_JOB_PROGRESS = `
  UPDATE analysis_jobs
  SET state = ?, progress_stage = ?, progress_percent = ?, progress_message = ?, updated_at = ?
  WHERE job_id = ? AND state IN ('queued', 'processing', 'reviewing')
    AND progress_percent <= ?
`;

const FAIL_JOB = `
  UPDATE analysis_jobs
  SET state = 'failed', progress_stage = 'failed', progress_message = ?,
      error_code = ?, error_message = ?, error_retryable = ?, updated_at = ?
  WHERE job_id = ? AND state IN ('queued', 'processing', 'reviewing')
`;

function json(value: unknown): string {
  return JSON.stringify(value);
}

function normalizeEtag(value: string): string {
  return value.trim().replace(/^W\//, "").replace(/^\"|\"$/g, "");
}

function assetsByAttempt(rows: AnalysisAssetRow[]): { failed: AnalysisAssetRow; reference?: AnalysisAssetRow } {
  const failed = rows.find((row) => row.attempt === "failed");
  const reference = rows.find((row) => row.attempt === "reference");
  if (!failed) throw new Error("analysis_assets_incomplete");
  return { failed, ...(reference ? { reference } : {}) };
}

export class AnalysisPersistence {
  private readonly db: D1DatabaseLike;
  private readonly uploads: R2BucketLike;

  constructor(db: D1DatabaseLike, uploads: R2BucketLike) {
    this.db = db;
    this.uploads = uploads;
  }

  async createJob(input: CreatePersistedJobInput): Promise<PersistedJob> {
    if (input.assets.failed.attempt !== "failed" || (input.assets.reference && input.assets.reference.attempt !== "reference")) {
      throw new Error("analysis_asset_attempt_mismatch");
    }
    if (input.assets.reference && input.assets.failed.assetId === input.assets.reference.assetId) {
      throw new Error("analysis_asset_ids_must_be_distinct");
    }

    await this.db.prepare(INSERT_JOB).bind(
      input.jobId,
      input.clientRequestId,
      input.contractVersion,
      input.assets.reference ? "Waiting for both private video uploads." : "Waiting for the private attempt upload.",
      input.retainVideo ? 1 : 0,
      input.locale ?? null,
      input.timeZone ?? null,
      json(input.request),
      input.requestHash,
      input.now,
      input.now,
    ).run();

    const job = await this.db.prepare(SELECT_JOB_BY_REQUEST)
      .bind(input.clientRequestId)
      .first<AnalysisJobRow>();
    if (!job) throw new Error("analysis_job_not_persisted");
    if (job.request_sha256 !== input.requestHash) {
      throw new Error("analysis_idempotency_conflict");
    }

    const attemptKinds: AttemptKind[] = input.assets.reference ? ["failed", "reference"] : ["failed"];
    const statements = attemptKinds.map((attempt) => {
      const asset = input.assets[attempt]!;
      return this.db.prepare(INSERT_ASSET).bind(
        asset.assetId,
        job.job_id,
        attempt,
        asset.objectKey,
        asset.expectedContentType,
        asset.expectedSizeBytes,
        json(asset.capture),
        asset.uploadTokenHash,
        asset.uploadExpiresAt,
        asset.clientQuality === undefined ? null : json(asset.clientQuality),
        input.retentionUntil,
        input.now,
      );
    });
    for (const attempt of attemptKinds) {
      const pose = input.poseEvidence?.[attempt];
      if (!pose) continue;
      statements.push(this.db.prepare(INSERT_CLIENT_EVIDENCE).bind(
        job.job_id,
        attempt,
        json(pose.evidence),
        pose.evidenceHash,
        input.evidenceDeleteAfter,
        input.now,
      ));
    }
    await this.db.batch(statements);

    return this.getJob(job.job_id).then((persisted) => {
      if (!persisted) throw new Error("analysis_job_assets_not_persisted");
      return persisted;
    });
  }

  async markSucceededWithResult(
    jobId: string,
    resultObjectKey: string,
    now: string,
  ): Promise<PersistedJob> {
    await this.db.prepare(SUCCEED_JOB).bind(
      "Evidence-backed review is ready.",
      resultObjectKey,
      now,
      jobId,
    ).run();
    const updated = await this.getJob(jobId);
    if (!updated) throw new Error("analysis_job_not_found");
    if (updated.job.state !== "succeeded" || updated.job.result_object_key !== resultObjectKey) {
      throw new Error("analysis_job_not_ready_for_result");
    }
    return updated;
  }

  async updateProgress(
    jobId: string,
    state: "processing" | "reviewing",
    stage: string,
    percent: number,
    message: string | undefined,
    now: string,
  ): Promise<PersistedJob> {
    const boundedPercent = Math.max(5, Math.min(99, Math.round(percent)));
    await this.db.prepare(UPDATE_JOB_PROGRESS).bind(
      state,
      stage,
      boundedPercent,
      message ?? null,
      now,
      jobId,
      boundedPercent,
    ).run();
    const updated = await this.getJob(jobId);
    if (!updated) throw new Error("analysis_job_not_found");
    return updated;
  }

  async markFailed(
    jobId: string,
    error: { code: string; message: string; retryable: boolean },
    now: string,
  ): Promise<PersistedJob> {
    await this.db.prepare(FAIL_JOB).bind(
      error.message,
      error.code,
      error.message,
      error.retryable ? 1 : 0,
      now,
      jobId,
    ).run();
    const updated = await this.getJob(jobId);
    if (!updated) throw new Error("analysis_job_not_found");
    return updated;
  }

  async getJob(jobId: string): Promise<PersistedJob | null> {
    const job = await this.db.prepare(SELECT_JOB_BY_ID).bind(jobId).first<AnalysisJobRow>();
    if (!job) return null;
    const { results } = await this.db.prepare(SELECT_ASSETS_BY_JOB)
      .bind(jobId)
      .all<AnalysisAssetRow>();
    return { job, assets: assetsByAttempt(results) };
  }

  async loadPoseEvidence(
    jobId: string,
  ): Promise<Partial<Record<AttemptKind, LoadedPoseEvidence>>> {
    const { results } = await this.db.prepare(SELECT_ACTIVE_CLIENT_EVIDENCE)
      .bind(jobId)
      .all<AnalysisClientEvidenceRow>();
    const evidence: Partial<Record<AttemptKind, LoadedPoseEvidence>> = {};
    for (const row of results) {
      try {
        evidence[row.attempt] = {
          evidence: JSON.parse(row.evidence_json) as unknown,
          evidenceHash: row.evidence_sha256,
          deleteAfter: row.delete_after,
        };
      } catch {
        throw new Error("analysis_client_evidence_corrupt");
      }
    }
    return evidence;
  }

  async redactExpiredPoseEvidence(jobId: string, now: string): Promise<number> {
    const result = await this.db.prepare(REDACT_EXPIRED_CLIENT_EVIDENCE)
      .bind(now, jobId, now)
      .run();
    return result.meta?.changes ?? 0;
  }

  async completeUploads(
    jobId: string,
    receipts: { failed: UploadReceiptInput; reference?: UploadReceiptInput },
    now: string,
  ): Promise<PersistedJob> {
    const persisted = await this.getJob(jobId);
    if (!persisted) throw new Error("analysis_job_not_found");
    if (persisted.job.state !== "uploading") return persisted;

    const attemptKinds: AttemptKind[] = persisted.assets.reference ? ["failed", "reference"] : ["failed"];
    const verified = await Promise.all(attemptKinds.map(async (attempt) => {
      const asset = persisted.assets[attempt]!;
      const receipt = receipts[attempt];
      if (!receipt) throw new Error(`analysis_${attempt}_receipt_missing`);
      if (receipt.assetId !== asset.asset_id) throw new Error(`analysis_${attempt}_asset_mismatch`);

      const object = await this.uploads.head(asset.object_key);
      if (!object) throw new Error(`analysis_${attempt}_upload_missing`);
      if (object.size !== asset.expected_size_bytes || receipt.sizeBytes !== object.size) {
        throw new Error(`analysis_${attempt}_size_mismatch`);
      }
      if (object.httpMetadata?.contentType !== asset.expected_content_type) {
        throw new Error(`analysis_${attempt}_content_type_mismatch`);
      }
      if (receipt.etag && normalizeEtag(receipt.etag) !== normalizeEtag(object.etag)) {
        throw new Error(`analysis_${attempt}_etag_mismatch`);
      }
      return { asset, object };
    }));

    const statements = verified.map(({ asset, object }) => this.db.prepare(VERIFY_ASSET).bind(
      object.size,
      object.etag,
      now,
      asset.asset_id,
      jobId,
    ));
    statements.push(this.db.prepare(QUEUE_JOB).bind(
      "Uploads verified. Waiting for the evidence processor; no analysis result exists yet.",
      now,
      now,
      jobId,
    ));
    await this.db.batch(statements);

    const updated = await this.getJob(jobId);
    if (!updated) throw new Error("analysis_job_disappeared");
    return updated;
  }

  async refreshUploadAuthorizations(
    jobId: string,
    authorizations: { failed: { tokenHash: string; expiresAt: string }; reference?: { tokenHash: string; expiresAt: string } },
  ): Promise<PersistedJob> {
    const persisted = await this.getJob(jobId);
    if (!persisted) throw new Error("analysis_job_not_found");
    if (persisted.job.state !== "uploading") throw new Error("analysis_uploads_already_finalized");
    const attemptKinds: AttemptKind[] = persisted.assets.reference ? ["failed", "reference"] : ["failed"];
    await this.db.batch(attemptKinds.map((attempt) => {
      const asset = persisted.assets[attempt]!;
      const authorization = authorizations[attempt];
      if (!authorization) throw new Error(`analysis_${attempt}_authorization_missing`);
      return this.db.prepare(REFRESH_UPLOAD_AUTHORIZATION).bind(
        authorization.tokenHash,
        authorization.expiresAt,
        asset.asset_id,
        jobId,
      );
    }));
    const updated = await this.getJob(jobId);
    if (!updated) throw new Error("analysis_job_disappeared");
    return updated;
  }

  async deleteExpiredMedia(jobId: string, now: string): Promise<number> {
    await this.redactExpiredPoseEvidence(jobId, now);
    const persisted = await this.getJob(jobId);
    if (!persisted) return 0;
    const expired = Object.values(persisted.assets).filter(
      (asset) => asset.upload_state !== "deleted" && asset.retention_until <= now,
    );
    if (expired.length === 0) return 0;

    await this.uploads.delete(expired.map((asset) => asset.object_key));
    await this.db.batch(expired.map((asset) => this.db.prepare(MARK_ASSET_DELETED).bind(
      now,
      asset.asset_id,
    )));
    return expired.length;
  }
}
