ALTER TABLE `analysis_jobs` ADD COLUMN `request_sha256` text NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `analysis_client_evidence` (
  `job_id` text NOT NULL REFERENCES `analysis_jobs`(`job_id`) ON DELETE CASCADE,
  `attempt` text NOT NULL CHECK (`attempt` IN ('failed', 'reference')),
  `evidence_json` text NOT NULL,
  `evidence_sha256` text NOT NULL,
  `delete_after` text NOT NULL,
  `created_at` text NOT NULL,
  `deleted_at` text,
  PRIMARY KEY (`job_id`, `attempt`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `analysis_client_evidence_retention_idx`
ON `analysis_client_evidence` (`deleted_at`, `delete_after`);
