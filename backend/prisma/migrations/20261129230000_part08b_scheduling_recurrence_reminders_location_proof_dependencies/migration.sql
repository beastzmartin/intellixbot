-- Part 08B: Additive Task Scheduling, Recurrence Series Cutoffs, Proof Submissions & Location Verification Migration
-- Safe & non-destructive; preserves all existing task, recurrence, reminder, dependency & submission data.

ALTER TABLE "tasks"
  ADD COLUMN IF NOT EXISTS "original_due_date" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "carried_forward_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "completion_proof_mode" TEXT NOT NULL DEFAULT 'ANY_ONE',
  ADD COLUMN IF NOT EXISTS "completion_proof_types" TEXT,
  ADD COLUMN IF NOT EXISTS "completion_proof_min_attachments" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "completion_proof_status" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "completion_proof_reviewed_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "completion_proof_reviewed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "completion_proof_review_comment" TEXT,
  ADD COLUMN IF NOT EXISTS "location_verification_status" TEXT NOT NULL DEFAULT 'NOT_REQUIRED';

ALTER TABLE "recurrence_rules"
  ADD COLUMN IF NOT EXISTS "skip_missed_occurrences" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "series_cutoff_index" INTEGER,
  ADD COLUMN IF NOT EXISTS "series_cutoff_date" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "task_completion_proofs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "proof_type" TEXT NOT NULL,
  "notes" TEXT,
  "external_url" TEXT,
  "attachments_json" TEXT,
  "submitted_by_id" TEXT NOT NULL,
  "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "reviewed_by_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "review_comment" TEXT,
  "rejection_reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_completion_proofs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_completion_proofs_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_completion_proofs_task_id_fkey"
    FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_completion_proofs_submitted_by_id_fkey"
    FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_completion_proofs_reviewed_by_id_fkey"
    FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "task_completion_proofs_task_id_version_key"
  ON "task_completion_proofs"("task_id", "version");
CREATE INDEX IF NOT EXISTS "task_completion_proofs_task_id_status_idx"
  ON "task_completion_proofs"("task_id", "status");
CREATE INDEX IF NOT EXISTS "task_completion_proofs_workspace_id_created_at_idx"
  ON "task_completion_proofs"("workspace_id", "created_at");

CREATE TABLE IF NOT EXISTS "task_location_verifications" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "target_latitude" DOUBLE PRECISION,
  "target_longitude" DOUBLE PRECISION,
  "allowed_radius_meters" DOUBLE PRECISION,
  "captured_latitude" DOUBLE PRECISION,
  "captured_longitude" DOUBLE PRECISION,
  "accuracy_meters" DOUBLE PRECISION,
  "distance_meters" DOUBLE PRECISION,
  "captured_at" TIMESTAMP(3),
  "reading_age_seconds" INTEGER,
  "exception_reason" TEXT,
  "exception_reviewed_by_id" TEXT,
  "exception_reviewed_at" TIMESTAMP(3),
  "exception_review_note" TEXT,
  "device_hint" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_location_verifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_location_verifications_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_location_verifications_task_id_fkey"
    FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_location_verifications_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_location_verifications_exception_reviewed_by_id_fkey"
    FOREIGN KEY ("exception_reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "task_location_verifications_task_id_created_at_idx"
  ON "task_location_verifications"("task_id", "created_at");
CREATE INDEX IF NOT EXISTS "task_location_verifications_workspace_id_status_idx"
  ON "task_location_verifications"("workspace_id", "status");

/*
-- ROLLBACK SQL (Execute manually only to revert this Part 08B additive migration):
DROP TABLE IF EXISTS "task_location_verifications";
DROP TABLE IF EXISTS "task_completion_proofs";
ALTER TABLE "recurrence_rules"
  DROP COLUMN IF EXISTS "series_cutoff_date",
  DROP COLUMN IF EXISTS "series_cutoff_index",
  DROP COLUMN IF EXISTS "skip_missed_occurrences";
ALTER TABLE "tasks"
  DROP COLUMN IF EXISTS "location_verification_status",
  DROP COLUMN IF EXISTS "completion_proof_review_comment",
  DROP COLUMN IF EXISTS "completion_proof_reviewed_at",
  DROP COLUMN IF EXISTS "completion_proof_reviewed_by_id",
  DROP COLUMN IF EXISTS "completion_proof_status",
  DROP COLUMN IF EXISTS "completion_proof_min_attachments",
  DROP COLUMN IF EXISTS "completion_proof_types",
  DROP COLUMN IF EXISTS "completion_proof_mode",
  DROP COLUMN IF EXISTS "carried_forward_count",
  DROP COLUMN IF EXISTS "original_due_date";
*/
