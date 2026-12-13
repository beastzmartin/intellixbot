-- Completion cycle (additive, non-destructive).
-- Every task starts in cycle 1; an executed reopen of a completed task starts the next cycle, so proof
-- submitted for an earlier completion can never satisfy a later one. Existing rows keep cycle 1:
-- history before this migration cannot be split into cycles reliably, so it is not guessed.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_cycle" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "task_completion_proofs" ADD COLUMN IF NOT EXISTS "completion_cycle" INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS "task_completion_proofs_task_id_completion_cycle_version_idx"
  ON "task_completion_proofs" ("task_id", "completion_cycle", "version");
-- Optional client idempotency key for proof submissions; a retried submission returns the stored proof.
ALTER TABLE "task_completion_proofs" ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "task_completion_proofs_task_id_idempotency_key_key"
  ON "task_completion_proofs" ("task_id", "idempotency_key");
