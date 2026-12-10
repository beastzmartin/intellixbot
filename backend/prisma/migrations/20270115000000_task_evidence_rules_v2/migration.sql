-- Evidence rules v2 (additive, nullable; no existing data changes).
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_evidence_rules" TEXT;
ALTER TABLE "task_completion_proofs" ADD COLUMN IF NOT EXISTS "evidence_json" TEXT;
