-- Rollback for 20270117000000_data_retention. Drops retention run history, export package records,
-- monthly attendance summaries and per-workspace retention settings. Export files in R2 stay until their
-- lifecycle expiry. Back up these tables first: summaries are the only copy of attendance months already purged.
DROP TABLE IF EXISTS "workspace_data_retention_settings";
DROP TABLE IF EXISTS "attendance_monthly_summaries";
DROP TABLE IF EXISTS "data_export_packages";
DROP TABLE IF EXISTS "data_retention_runs";
