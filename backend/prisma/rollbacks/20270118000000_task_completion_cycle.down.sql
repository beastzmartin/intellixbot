-- Rollback for 20270118000000_task_completion_cycle.
DROP INDEX IF EXISTS "task_completion_proofs_task_id_idempotency_key_key";
ALTER TABLE "task_completion_proofs" DROP COLUMN IF EXISTS "idempotency_key";
-- Drops cycle numbers; proofs from earlier completions then count toward the current one again.
DROP INDEX IF EXISTS "task_completion_proofs_task_id_completion_cycle_version_idx";
ALTER TABLE "task_completion_proofs" DROP COLUMN IF EXISTS "completion_cycle";
ALTER TABLE "tasks" DROP COLUMN IF EXISTS "completion_cycle";
