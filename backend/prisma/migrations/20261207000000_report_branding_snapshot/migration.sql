-- Snapshot website and workspace branding on generated reports
ALTER TABLE "generated_reports"
ADD COLUMN IF NOT EXISTS "branding_snapshot" JSONB;

