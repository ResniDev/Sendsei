ALTER TABLE `analysis_assets` ADD COLUMN `upload_token_hash` text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE `analysis_assets` ADD COLUMN `upload_expires_at` text NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
