-- AlterTable
ALTER TABLE "generated_reports" ADD COLUMN     "is_summary" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "scope_project_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "summary_data" JSONB;

-- AlterTable
ALTER TABLE "report_center_settings" ADD COLUMN     "allowed_formats" TEXT[] DEFAULT ARRAY['CSV', 'XLSX', 'PDF']::TEXT[],
ADD COLUMN     "default_basis" TEXT NOT NULL DEFAULT 'CREATED',
ADD COLUMN     "default_columns" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "default_period" TEXT NOT NULL DEFAULT 'ALL_TIME',
ADD COLUMN     "default_type" TEXT NOT NULL DEFAULT 'TASK',
ADD COLUMN     "default_visibility" TEXT NOT NULL DEFAULT 'PRIVATE',
ADD COLUMN     "include_archived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "include_cancelled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "pdf_branding" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "report_preferences" (
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_preferences_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- AddForeignKey
ALTER TABLE "report_preferences" ADD CONSTRAINT "report_preferences_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preferences" ADD CONSTRAINT "report_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At least one format stays available, and only known ones
ALTER TABLE "report_center_settings" ADD CONSTRAINT "report_center_settings_formats"
  CHECK (cardinality("allowed_formats") > 0 AND "allowed_formats" <@ ARRAY['CSV','XLSX','PDF']::text[]);

-- Rollback:
--   DROP TABLE "report_preferences";
--   ALTER TABLE "report_center_settings" DROP CONSTRAINT "report_center_settings_formats";
--   ALTER TABLE "report_center_settings" DROP COLUMN "default_type", DROP COLUMN "default_period", DROP COLUMN "default_basis",
--     DROP COLUMN "default_visibility", DROP COLUMN "default_columns", DROP COLUMN "allowed_formats", DROP COLUMN "include_archived",
--     DROP COLUMN "include_cancelled", DROP COLUMN "pdf_branding";
--   ALTER TABLE "generated_reports" DROP COLUMN "summary_data", DROP COLUMN "is_summary", DROP COLUMN "scope_project_ids";
