/**
 * Runtime-safe schema statements for Sendsei's durable ingestion records.
 *
 * Deployments apply the checked-in SQL migration under `drizzle/`. These
 * single-statement exports are also useful for isolated worker tests and local
 * bootstrap code; keeping each statement separate avoids D1's multiline
 * `exec()` behaviour.
 */
export const createAnalysisJobsTable = `
  CREATE TABLE IF NOT EXISTS analysis_jobs (
    job_id TEXT PRIMARY KEY NOT NULL,
    client_request_id TEXT NOT NULL UNIQUE,
    contract_version TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('uploading', 'queued', 'processing', 'reviewing', 'succeeded', 'failed')),
    progress_stage TEXT NOT NULL,
    progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
    progress_message TEXT,
    retain_video INTEGER NOT NULL DEFAULT 0 CHECK (retain_video IN (0, 1)),
    locale TEXT,
    time_zone TEXT,
    request_json TEXT NOT NULL,
    request_sha256 TEXT NOT NULL DEFAULT '',
    result_object_key TEXT,
    error_code TEXT,
    error_message TEXT,
    error_retryable INTEGER CHECK (error_retryable IS NULL OR error_retryable IN (0, 1)),
    upload_completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

export const createAnalysisClientEvidenceTable = `
  CREATE TABLE IF NOT EXISTS analysis_client_evidence (
    job_id TEXT NOT NULL REFERENCES analysis_jobs(job_id) ON DELETE CASCADE,
    attempt TEXT NOT NULL CHECK (attempt IN ('failed', 'reference')),
    evidence_json TEXT NOT NULL,
    evidence_sha256 TEXT NOT NULL,
    delete_after TEXT NOT NULL,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    PRIMARY KEY (job_id, attempt)
  )
`;

export const createAnalysisAssetsTable = `
  CREATE TABLE IF NOT EXISTS analysis_assets (
    asset_id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES analysis_jobs(job_id) ON DELETE CASCADE,
    attempt TEXT NOT NULL CHECK (attempt IN ('failed', 'reference')),
    object_key TEXT NOT NULL UNIQUE,
    upload_state TEXT NOT NULL DEFAULT 'pending' CHECK (upload_state IN ('pending', 'verified', 'deleted')),
    expected_content_type TEXT NOT NULL,
    expected_size_bytes INTEGER NOT NULL CHECK (expected_size_bytes > 0),
    upload_token_hash TEXT NOT NULL,
    upload_expires_at TEXT NOT NULL,
    uploaded_size_bytes INTEGER,
    uploaded_etag TEXT,
    capture_json TEXT NOT NULL,
    client_quality_json TEXT,
    retention_until TEXT NOT NULL,
    created_at TEXT NOT NULL,
    verified_at TEXT,
    deleted_at TEXT,
    UNIQUE (job_id, attempt)
  )
`;

export const createAnalysisAssetsJobIndex = `
  CREATE INDEX IF NOT EXISTS analysis_assets_job_id_idx
  ON analysis_assets (job_id)
`;

export const createAnalysisAssetsRetentionIndex = `
  CREATE INDEX IF NOT EXISTS analysis_assets_retention_idx
  ON analysis_assets (upload_state, retention_until)
`;

export const createAnalysisJobsStateIndex = `
  CREATE INDEX IF NOT EXISTS analysis_jobs_state_updated_idx
  ON analysis_jobs (state, updated_at)
`;

export const createAnalysisClientEvidenceRetentionIndex = `
  CREATE INDEX IF NOT EXISTS analysis_client_evidence_retention_idx
  ON analysis_client_evidence (deleted_at, delete_after)
`;

export const ANALYSIS_SCHEMA_STATEMENTS = [
  createAnalysisJobsTable,
  createAnalysisAssetsTable,
  createAnalysisClientEvidenceTable,
  createAnalysisAssetsJobIndex,
  createAnalysisAssetsRetentionIndex,
  createAnalysisJobsStateIndex,
  createAnalysisClientEvidenceRetentionIndex,
] as const;
