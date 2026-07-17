PRAGMA foreign_keys = ON;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `analysis_jobs` (
  `job_id` text PRIMARY KEY NOT NULL,
  `client_request_id` text NOT NULL UNIQUE,
  `contract_version` text NOT NULL,
  `state` text NOT NULL CHECK (`state` IN ('uploading', 'queued', 'processing', 'reviewing', 'succeeded', 'failed')),
  `progress_stage` text NOT NULL,
  `progress_percent` integer NOT NULL DEFAULT 0 CHECK (`progress_percent` BETWEEN 0 AND 100),
  `progress_message` text,
  `retain_video` integer NOT NULL DEFAULT 0 CHECK (`retain_video` IN (0, 1)),
  `locale` text,
  `time_zone` text,
  `request_json` text NOT NULL,
  `result_object_key` text,
  `error_code` text,
  `error_message` text,
  `error_retryable` integer CHECK (`error_retryable` IS NULL OR `error_retryable` IN (0, 1)),
  `upload_completed_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `analysis_assets` (
  `asset_id` text PRIMARY KEY NOT NULL,
  `job_id` text NOT NULL REFERENCES `analysis_jobs`(`job_id`) ON DELETE CASCADE,
  `attempt` text NOT NULL CHECK (`attempt` IN ('failed', 'reference')),
  `object_key` text NOT NULL UNIQUE,
  `upload_state` text NOT NULL DEFAULT 'pending' CHECK (`upload_state` IN ('pending', 'verified', 'deleted')),
  `expected_content_type` text NOT NULL,
  `expected_size_bytes` integer NOT NULL CHECK (`expected_size_bytes` > 0),
  `uploaded_size_bytes` integer,
  `uploaded_etag` text,
  `capture_json` text NOT NULL,
  `client_quality_json` text,
  `retention_until` text NOT NULL,
  `created_at` text NOT NULL,
  `verified_at` text,
  `deleted_at` text,
  UNIQUE (`job_id`, `attempt`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `analysis_assets_job_id_idx` ON `analysis_assets` (`job_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `analysis_assets_retention_idx` ON `analysis_assets` (`upload_state`, `retention_until`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `analysis_jobs_state_updated_idx` ON `analysis_jobs` (`state`, `updated_at`);
