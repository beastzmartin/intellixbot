-- Rollback for 20270115000000_task_evidence_rules_v2.
-- Drops evidence rules v2 data (rules and structured evidence). Back up first:
--   pg_dump -t tasks -t task_completion_proofs ...
ALTER TABLE "task_completion_proofs" DROP COLUMN IF EXISTS "evidence_json";
ALTER TABLE "tasks" DROP COLUMN IF EXISTS "completion_evidence_rules";
