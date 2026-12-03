-- AI Ideas and AI Reports.
-- Insights written by the Intellix AI Engine from a generated report's own statistics (summary_data). Additive
-- and nullable: existing reports keep working, and dropping the column only removes stored AI text.
ALTER TABLE "generated_reports" ADD COLUMN IF NOT EXISTS "ai_insights" JSONB;

-- Rollback:
-- ALTER TABLE "generated_reports" DROP COLUMN IF EXISTS "ai_insights";
